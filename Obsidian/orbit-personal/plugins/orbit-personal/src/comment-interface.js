"use strict";
const { CommentsCorePlugin } = require("../../../../orbit-core/comments/plugin-core");
const { discussionTopics, recentDeletion } = require("../../../../orbit-core/comments/comment-topics");
const { digest } = require("../../../../orbit-core/markdown/markdown");
const { captureAnchor, validateAnchor, normalized, commentPath } = require("../../../../orbit-core/collab/comment-anchor");
const { captureOrigin, captureRange, legacyEnd } = require("../../../../orbit-core/collab/comment-origin");
const { storeRetry } = require("../../../../orbit-core/storage/store-retry");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { inStore, ROOT } = require("../../../core/store-layout");
const { newId } = require("../../../core/constants");
const { PERSON, coded } = require("./comment-store");

const EVENT = "orbit-personal:comments", CORE_EVENT = "orbit-comments:changed";
const TEXT_FIELDS = Object.freeze(["text", "deleted"]);
const sameHeads = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && [...a].sort().join("\0") === [...b].sort().join("\0");
const conflictsOf = r => Object.keys(r?.conflicts || {});
const commentable = p => typeof p === "string" && commentPath(p) && !inStore(p);
const captureKey = a => a && typeof a === "object" ? [a.path, a.kind, a.from, a.to, a.textHash, a.documentHash].join("|") : "";
const locSig = e => e ? `${e.status}|${e.path}|${e.from}|${e.to}|${e.documentHash}|${e.line}|${e.lastLine}|${e.mode}|${e.exact}|${e.deleted ? 1 : 0}|${e.follow?.state || ""}|${e.follow?.changed ? 1 : 0}` : "";

function headsBesidesMoves({ heads, history }) {
  const events = new Map(history.map(e => [e.id, e])), found = new Set(), elsewhere = a => JSON.stringify({ ...a, path: "" });
  const anchorBefore = e => { for (let prev = events.get(e.parents[0]); prev; prev = events.get(prev.parents[0])) if (prev.patch.anchor) return prev.patch.anchor; return null; };
  const isMove = e => e.parents.length > 0 && Object.keys(e.patch).every(k => k === "anchor" || k === "authors") && elsewhere(e.patch.anchor) === elsewhere(anchorBefore(e));
  const visit = id => { const e = events.get(id); if (isMove(e)) e.parents.forEach(visit); else found.add(id); };
  heads.forEach(visit);
  return [...found];
}
const unchangedSince = (record, heads) => sameHeads(record.heads, heads) || sameHeads(headsBesidesMoves(record), heads);

class CommentInterface {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, version: 1, locations: new Map(), pathTopics: new Map(), documents: new Map(),
      reading: new Map(), captures: new Map(), dirtyPaths: null, locationsVersion: 0, running: null, pending: false, timer: null, undoTimer: null, started: false, disposed: false,
    });
    this.retry = storeRetry(() => this.refresh().catch(() => {}));
  }
  get service() { return this.plugin.commentService || null; }
  get store() { return this.service?.store || null; }
  get commentsRevision() { return this.store?.revision ?? 0; }
  healthy() { return !this.disposed && Boolean(this.service?.healthy()); }
  api() {
    return (this.apiObject ||= Object.freeze({
      version: 1, getActor: () => PERSON, getMembers: () => [{ id: PERSON, label: t("You") }],
      get: (kind, id) => kind === "comment" ? this.store?.get(id) || null : null,
      list: kind => kind === "comment" ? this.store?.list() || [] : [],
      comments: this, refresh: () => this.refresh(), errors: () => [], journalRevision: () => this.commentsRevision,
      workspace: Object.freeze({ allowedSource: commentable, diagnostics: Object.freeze([]) }),
    }));
  }
  start() {
    if (this.started || this.disposed) return;
    this.started = true;
    const { vault, workspace } = this.app, plugin = this.plugin;
    plugin.registerEvent(vault.on("modify", f => this.touched(f?.path)));
    plugin.registerEvent(vault.on("rename", (f, old) => { if (this.documents.delete(old)) this.bump(); this.touched(f?.path); this.schedule(); }));
    plugin.registerEvent(vault.on("delete", f => { if (this.documents.delete(f?.path)) this.bump(); this.schedule(); }));
    plugin.registerEvent(vault.on("create", f => this.created(f?.path)));
    plugin.registerEvent(workspace.on("orbit-history-source:changed", () => this.schedule(0)));
    plugin.registerEvent(workspace.on("file-open", f => { if (f?.path) void this.readDocument(f.path); }));
    this.unsubscribe = this.service.subscribe(d => { if (!d?.locations) this.schedule(0); });
    for (const leaf of workspace.getLeavesOfType?.("markdown") || []) { const p = leaf.view?.file?.path; if (p) void this.readDocument(p); }
    this.schedule(0);
  }
  dispose() { this.disposed = true; clearTimeout(this.timer); clearTimeout(this.undoTimer); this.retry.reset(); this.unsubscribe?.(); this.captures.clear(); }
  bump() {
    this.locationsVersion++;
    if (!this.disposed) for (const name of [EVENT, CORE_EVENT]) this.app.workspace.trigger(name, { locations: true });
  }
  schedule(delay = 150, path = "") {
    if (this.disposed) return;
    if (path) this.dirtyPaths?.add(path);
    else this.dirtyPaths = null;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.refresh({ touched: true }).catch(e => this.plugin.logger?.warn?.("comments.locations-failed",
      { error: e?.name || "Error" })); }, delay);
  }
  created(p) {
    if (!commentable(p) || !this.service?.roots().some(r => this.service.onPath(r, p))) return false;
    void this.readDocument(p);
    this.schedule(0, p);
    return true;
  }
  touched(p) {
    if (!commentable(p)) return;
    if (this.documents.has(p)) void this.readDocument(p);
    if (this.pathTopics.has(p)) this.schedule(150, p);
  }
  document(p) {
    if (!this.healthy() || !commentable(p)) return null;
    const known = this.documents.get(p);
    if (!known) void this.readDocument(p);
    return known || null;
  }
  async readDocument(p) {
    if (!commentable(p)) return null;
    if (this.reading.has(p)) return this.reading.get(p);
    const task = (async () => {
      let raw = null;
      try { raw = await this.service?.rawOf(p); } catch { return this.documents.get(p) || null; }
      if (this.disposed) return null;
      if (typeof raw !== "string") { if (this.documents.delete(p)) this.bump(); return null; }
      return this.remember(p, raw, true);
    })().finally(() => this.reading.delete(p));
    this.reading.set(p, task);
    return task;
  }
  remember(p, raw, announce) {
    const documentHash = digest(raw), known = this.documents.get(p);
    if (known?.documentHash === documentHash) return known;
    const doc = Object.freeze({ path: p, documentHash, documentKey: "" });
    this.documents.set(p, doc);
    if (announce) this.bump();
    return doc;
  }
  location(id) {
    const root = this.service?.rootOf(id), known = this.locations.get(id);
    if (!root) return { status: "detached" };
    const path = this.service.pathOf(root), doc = this.documents.get(path);
    return known?.path === path && (known.status === "deleted" || !doc || doc.documentHash === known.documentHash) ? known : { status: "pending", path };
  }
  topicsOn(p) { return [...(this.pathTopics.get(p) || [])]; }
  async refresh({ scan = false, touched = false } = {}) {
    if (!touched) this.dirtyPaths = null;
    if (scan) await Promise.all([...this.reading.values()]);
    if (this.running) { this.pending = true; return this.running; }
    this.running = (async () => {
      do {
        this.pending = false;
        if (!this.healthy()) return;
        const partial = this.dirtyPaths;
        this.dirtyPaths = new Set();
        const next = new Map(), byPath = new Map(), texts = new Map();
        let changed = false, unread = false;
        for (const root of this.service.roots()) {
          if (this.disposed) return;
          const p = this.service.pathOf(root), known = this.locations.get(root.id);
          let entry = known;
          if (!partial || partial.has(p) || known?.path !== p) {
            if (!texts.has(p)) texts.set(p, await this.textAt(p));
            const text = texts.get(p);
            unread ||= text.unread;
            entry = text.unread ? (known?.path === p ? known : null) : await this.placed(root, p, text, known);
          }
          if (entry && locSig(entry) !== locSig(known)) changed = true;
          if (entry) next.set(root.id, entry);
          if (entry?.status !== "deleted") { if (!byPath.has(p)) byPath.set(p, new Set()); byPath.get(p).add(root.id); }
        }
        if (next.size !== this.locations.size || byPath.size !== this.pathTopics.size) changed = true;
        for (const [p, { raw, unread: missed }] of texts) if (!missed && raw !== null && commentable(p)) {
          const prev = this.documents.get(p);
          if (this.remember(p, raw, false) !== prev) changed = true;
        }
        if (!changed) for (const [p, ids] of byPath) {
          const prev = this.pathTopics.get(p);
          if (!prev || prev.size !== ids.size || [...ids].some(id => !prev.has(id))) { changed = true; break; }
        }
        this.locations = next; this.pathTopics = byPath;
        if (unread) this.retry.schedule(); else this.retry.reset();
        if (changed) this.bump();
      } while (this.pending && !this.disposed);
    })().finally(() => { this.running = null; });
    return this.running;
  }
  async textAt(p) {
    try {
      const raw = await this.service.rawOf(p);
      return { raw, hash: raw === null ? "" : digest(raw), unread: false };
    } catch { return { raw: null, hash: "", unread: true }; }
  }
  async placed(root, p, { raw, hash }, known) {
    try {
      const { location, mode } = await this.service.resolveLocation(root, p, raw, hash);
      return Object.freeze({ ...location, path: p, mode, documentHash: hash });
    } catch (error) {
      this.service.misplaced(root, p, error);
      return known?.path === p ? known : null;
    }
  }
  query(filters = {}) {
    if (!this.healthy()) return [];
    return discussionTopics({ comments: this.store.list(), actor: PERSON, members: [], location: id => this.location(id), archived: () => false, hidden: () => null, admins: [] },
      { path: typeof filters?.path === "string" ? filters.path : "", text: typeof filters?.text === "string" ? filters.text : "" });
  }
  rootFor(id) {
    const root = this.service?.rootOf(id);
    return !root || conflictsOf(root).some(f => !TEXT_FIELDS.includes(f)) ? null : root;
  }
  revision(kind, id) {
    const root = kind === "document" ? this.rootFor(id) : null;
    if (!root) throw coded("The comment topic is unavailable or conflicted.", "CONFLICT");
    const doc = this.documents.get(this.service.pathOf(root));
    return { expectedTopicHeads: headsBesidesMoves(root), ...(doc ? { expectedSourceHash: doc.documentHash } : {}) };
  }
  canWrite(kind, id) { return kind === "document" && this.healthy() && Boolean(this.rootFor(id)); }
  canChangeRange(id) { return this.healthy() && Boolean(this.rootFor(id)); }
  async capture({ path, expectedHash, from = 0, to = 0, mode = "text" } = {}) {
    const file = this.healthy() && commentable(path) ? this.service.page(path) : null;
    if (!file) throw coded("Save and reindex the document before capturing a comment.", "NOT_FOUND");
    const raw = await this.app.vault.read(file);
    if (digest(raw) !== expectedHash) throw coded("Source changed before capturing the comment.", "CONFLICT");
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) throw coded("Selection is outside the saved document.", "INVALID_ARGUMENT");
    this.remember(path, raw, true);
    if (from === to) return captureAnchor(path, raw, { from: 0, to: 0 });
    const text = normalized(raw);
    if (to > text.length) throw coded("Selection is outside the saved document.", "INVALID_ARGUMENT");
    const anchor = captureAnchor(path, raw, { from, to: legacyEnd(text, from, to) });
    this.captures.set(captureKey(anchor), { range: captureRange(raw, anchor, { from, to, mode: mode === "structure" ? "structure" : "text" }),
      origin: captureOrigin(raw, { state: "range", from, to }) });
    if (this.captures.size > 32) this.captures.delete(this.captures.keys().next().value);
    return anchor;
  }
  async add({ id = newId(), topicKind, topicId = "", text, parentId = "", anchor = null, expectedSourceHash, expectedTopicHeads, expectedParentHeads } = {}) {
    if (topicKind !== "document") throw coded("Unknown comment topic.", "INVALID_ARGUMENT");
    if (!this.healthy()) throw coded("Comments are not available yet.", "NOT_READY");
    if (typeof text !== "string" || !text.trim()) throw coded("Write the comment's text.", "INVALID_ARGUMENT");
    if (!this.store.get(id)) await (topicId ? this.addReply({ id, topicId, parentId, text, expectedTopicHeads, expectedParentHeads })
      : this.addThread({ id, parentId, text, anchor, expectedSourceHash }));
    this.schedule(0);
    return { id, heads: [...(this.store.get(id)?.heads || [])] };
  }
  async addThread({ id, parentId, text, anchor, expectedSourceHash }) {
    if (parentId) throw coded("A new document thread cannot have a parent.", "INVALID_ARGUMENT");
    validateAnchor(anchor);
    const file = commentable(anchor.path) ? this.service.page(anchor.path) : null;
    if (!file) throw coded("Save and reindex the document before capturing a comment.", "NOT_FOUND");
    const raw = await this.app.vault.read(file);
    if (expectedSourceHash && digest(raw) !== expectedSourceHash) throw coded("Source revision changed. Refresh before commenting.", "CONFLICT");
    const key = captureKey(anchor), kept = this.captures.get(key);
    const origin = kept?.origin || captureOrigin(raw, anchor.kind === "range" ? { state: "range", from: anchor.from, to: anchor.to } : { state: "document" });
    await this.store.create(id, { documentId: id, text, resolved: false, deleted: false, anchor, origin, authors: [PERSON], ...(kept?.range ? { range: kept.range } : {}) });
    this.captures.delete(key);
    await this.service.keepWithNote(file, anchor.path);
  }
  async addReply({ id, topicId, parentId, text, expectedTopicHeads, expectedParentHeads }) {
    const root = this.rootFor(topicId), parent = parentId ? this.store.get(parentId) : root;
    if (!root || !unchangedSince(root, expectedTopicHeads)) throw coded("Document thread changed. Review it before replying.", "CONFLICT");
    if (root.values.resolved) throw coded("Reopen the resolved thread before replying.", "CONFLICT");
    if (!parent || parent.values.documentId !== topicId || (expectedParentHeads && !unchangedSince(parent, expectedParentHeads))) {
      throw coded("Reply target changed. Review before replying.", "CONFLICT");
    }
    const path = this.service.pathOf(root), raw = await this.service.rawOf(path);
    if (raw === null) throw coded("The thread's note is gone; a reply needs the note.", "CONFLICT");
    const origin = await this.service.replyOrigin(root, path, raw);
    await this.store.create(id, { documentId: topicId, parentId: parent.id, text, deleted: false, origin, authors: [PERSON] });
  }
  async write(id, patch, expectedHeads) {
    const record = this.store?.get(id);
    if (!record || !Array.isArray(expectedHeads)) throw coded("Query the comment and provide expectedHeads.", record ? "INVALID_ARGUMENT" : "NOT_FOUND");
    if (!sameHeads(record.heads, expectedHeads)) throw coded("This comment changed. Read the thread again.", "CONFLICT");
    const change = Object.fromEntries(Object.entries(patch).filter(([k, v]) => record.values[k] !== v || Object.hasOwn(record.conflicts || {}, k)));
    if (Object.keys(change).length) await this.store.append(id, { ...change, authors: [PERSON] }, { parents: record.heads });
    this.schedule(0);
    return { id };
  }
  async edit(id, patch, options = {}) {
    const keys = Object.keys(patch || {});
    if (!keys.length || keys.some(k => !TEXT_FIELDS.includes(k)) || (Object.hasOwn(patch, "deleted") && typeof patch.deleted !== "boolean")) {
      throw coded("Comment edits support text and deleted only.", "INVALID_ARGUMENT");
    }
    if (Object.hasOwn(patch, "text") && (typeof patch.text !== "string" || !patch.text.trim())) throw coded("Write the comment's text.", "INVALID_ARGUMENT");
    return this.write(id, patch, options?.expectedHeads);
  }
  async resolve(id, resolved, options = {}) {
    const root = this.service?.rootOf(id);
    if (!root || typeof resolved !== "boolean"
      || !Array.isArray(options?.expectedHeads)) throw coded("Resolve a root comment with explicit expectedHeads.", root ? "INVALID_ARGUMENT" : "NOT_FOUND");
    return this.write(id, { resolved }, options.expectedHeads);
  }
  async reattach(id, anchor, options = {}) {
    if (!this.service?.rootOf(id)) throw coded("No thread has this ID.", "NOT_FOUND");
    validateAnchor(anchor);
    const key = captureKey(anchor), kept = this.captures.get(key);
    const result = await this.write(id, { anchor, ...(kept?.range ? { range: kept.range } : {}) }, options?.expectedHeads);
    this.captures.delete(key);
    return result;
  }
  changeRange(id, anchor, options = {}) { return this.reattach(id, anchor, options); }
  remove(id, options = {}) { return this.write(id, { deleted: true }, options?.expectedHeads); }
  pendingUndo(ids, now = Date.now()) {
    const found = (ids || []).map(id => ({ id, ...recentDeletion(this.store?.get(id), null, PERSON, now) })).filter(f => f.until);
    if (found.length) this.endUndoAt(Math.min(...found.map(f => f.until)));
    return found.sort((a, b) => b.until - a.until)[0] || null;
  }
  endUndoAt(until) { this.undoTimer ??= setTimeout(() => { this.undoTimer = null; this.bump(); }, Math.max(0, until - Date.now()) + 80); }
  undo(id) { return this.write(id, { deleted: false }, this.store?.get(id)?.heads); }
  attribution(record) {
    const v = record?.values;
    return Array.isArray(v?.authors) && v.authors.length && v.agent ? {
      authors: v.authors.filter(a => a !== PERSON), agent: v.agent
    } : null;
  }
  threads(f) { return this.service.threads(f); }
  thread(id) { return this.service.thread(id); }
  async pathThreads(p) {
    const own = c => (c.agent ? { ...c, authors: c.authors.filter(a => a !== PERSON) } : c);
    const undoable = root => Boolean(this.pendingUndo([root, ...this.service.repliesOf(root.id)].map(r => r.id)));
    return (await this.service.pathThreads(p, { undoable })).map(th => ({ ...th, comments: th.comments.map(own) }));
  }
  threadsRevision() { return this.service?.threadsRevision() ?? ""; }
}

const personalAdapter = plugin => Object.freeze({
  edition: "personal", host: "orbit-personal", board: false, purge: false, deviceKey: "orbit-personal-comments-show-resolved",
  service: () => plugin.disposed || !plugin.commentInterface?.healthy() ? null : plugin.commentInterface.api(),
  can: () => true, text: k => k === "replying-to" ? "" : undefined,
  get catalogs() { return [require("../../../../orbit-core/locales/personal/comments-ui"), require("./catalog")]; },
  events: Object.freeze({ thread: Object.freeze([EVENT]), sidebar: Object.freeze([EVENT]), posted: Object.freeze([EVENT]),
    service: Object.freeze([EVENT]), legacy: Object.freeze([EVENT]) }),
  store: ROOT, hidden: p => !commentable(p),
  loadSettings: () => ({ ...(plugin.settings?.comments || {}) }),
  saveSettings: values => plugin.updateSettings({ comments: values }),
  openHistory: (p, o) => plugin.openHistory(p, o), settingsTab: () => null,
});

class PersonalComments extends CommentsCorePlugin {
  constructor(plugin) {
    super(plugin.app, plugin.manifest);
    this.host = plugin;
    this.adapter = plugin.commentsAdapter || personalAdapter(plugin);
    }
}
module.exports = { CommentInterface, PersonalComments, personalAdapter, commentable };
