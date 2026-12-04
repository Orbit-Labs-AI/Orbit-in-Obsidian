"use strict";

const { CommentsCorePlugin } = require("../../../../orbit-core/comments/plugin-core");
const { discussionTopics } = require("../../../../orbit-core/comments/comment-topics");
const { digest } = require("../../../../orbit-core/markdown/markdown");
const { captureAnchor, validateAnchor, normalized, commentPath } = require("../../../../orbit-core/collab/comment-anchor");
const { captureOrigin, captureRange, legacyEnd } = require("../../../../orbit-core/collab/comment-origin");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { inStore, ROOT } = require("../../../core/store-layout");
const { newId } = require("../../../core/constants");
const { PERSON, coded } = require("./comment-store");

const EVENT = "orbit-personal:comments";
const TEXT_FIELDS = Object.freeze(["text", "deleted"]);
const sameHeads = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && [...a].sort().join("\0") === [...b].sort().join("\0");
const conflictsOf = record => Object.keys(record?.conflicts || {});
const commentable = path => typeof path === "string" && commentPath(path) && !inStore(path);
const captureKey = anchor => anchor && typeof anchor === "object" ? [anchor.path, anchor.kind, anchor.from, anchor.to, anchor.textHash, anchor.documentHash].join("|") : "";

class CommentInterface {
  constructor(plugin) {
    this.plugin = plugin; this.app = plugin.app; this.version = 1;
    this.locations = new Map(); this.pathTopics = new Map(); this.documents = new Map(); this.reading = new Map(); this.captures = new Map();
    this.locationsVersion = 0; this.running = null; this.pending = false; this.timer = null; this.started = false; this.disposed = false;
  }
  get service() { return this.plugin.commentService || null; }
  get store() { return this.service?.store || null; }
  healthy() { return !this.disposed && Boolean(this.service?.healthy()); }
  api() {
    if (!this.apiObject) this.apiObject = Object.freeze({
      version: 1,
      getActor: () => PERSON,
      getMembers: () => [{ id: PERSON, label: t("You") }],
      get: (kind, id) => kind === "comment" ? this.store?.get(id) || null : null,
      list: kind => kind === "comment" ? this.store?.list() || [] : [],
      comments: this,
      refresh: () => this.refresh(),
      errors: () => [],
    });
    return this.apiObject;
  }
  start() {
    if (this.started || this.disposed) return;
    this.started = true;
    const { vault, workspace } = this.app, plugin = this.plugin;
    plugin.registerEvent(vault.on("modify", file => this.touched(file?.path)));
    plugin.registerEvent(vault.on("rename", (file, oldPath) => { if (this.documents.delete(oldPath)) this.bump(); this.touched(file?.path); this.schedule(); }));
    plugin.registerEvent(vault.on("delete", file => { if (this.documents.delete(file?.path)) this.bump(); this.schedule(); }));
    plugin.registerEvent(vault.on("create", file => this.created(file?.path)));
    plugin.registerEvent(workspace.on("file-open", file => { if (file?.path) void this.readDocument(file.path); }));
    this.unsubscribe = this.service.subscribe(detail => { if (!detail?.locations) this.schedule(0); });
    for (const leaf of workspace.getLeavesOfType?.("markdown") || []) { const path = leaf.view?.file?.path; if (path) void this.readDocument(path); }
    this.schedule(0);
  }
  dispose() { this.disposed = true; clearTimeout(this.timer); this.unsubscribe?.(); this.captures.clear(); }
  bump() { this.locationsVersion++; if (!this.disposed) this.app.workspace.trigger(EVENT, { locations: true }); }
  schedule(delay = 150) {
    if (this.disposed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.refresh().catch(error => this.plugin.logger?.warn?.("comments.locations-failed", { error: error?.name || "Error" })); }, delay);
  }
  created(path) {
    if (!commentable(path) || !this.service?.roots().some(root => this.service.onPath(root, path))) return false;
    void this.readDocument(path);
    this.schedule(0);
    return true;
  }
  touched(path) {
    if (!commentable(path)) return;
    if (this.documents.has(path)) void this.readDocument(path);
    if (this.pathTopics.has(path)) this.schedule();
  }
  document(path) {
    if (!this.healthy() || !commentable(path)) return null;
    const known = this.documents.get(path);
    if (!known) void this.readDocument(path);
    return known || null;
  }
  async readDocument(path) {
    if (!commentable(path)) return null;
    if (this.reading.has(path)) return this.reading.get(path);
    const task = (async () => {
      const raw = await this.service?.rawOf(path);
      if (this.disposed) return null;
      if (typeof raw !== "string") { if (this.documents.delete(path)) this.bump(); return null; }
      return this.remember(path, raw, true);
    })().finally(() => this.reading.delete(path));
    this.reading.set(path, task);
    return task;
  }
  remember(path, raw, announce) {
    const documentHash = digest(raw), known = this.documents.get(path);
    if (known?.documentHash === documentHash) return known;
    const doc = Object.freeze({ path, documentHash, documentKey: "" });
    this.documents.set(path, doc);
    if (announce) this.bump();
    return doc;
  }
  location(id) {
    const known = this.locations.get(id);
    if (known) return known;
    const root = this.service?.rootOf(id);
    return root ? { status: "pending", path: this.service.pathOf(root) } : { status: "detached" };
  }
  topicsOn(path) { return [...(this.pathTopics.get(path) || [])]; }
  async refresh() {
    if (this.running) { this.pending = true; return this.running; }
    this.running = (async () => {
      do {
        this.pending = false;
        if (!this.healthy()) return;
        const next = new Map(), byPath = new Map(), texts = new Map();
        for (const root of this.service.roots()) {
          if (this.disposed) return;
          const path = this.service.pathOf(root);
          if (!texts.has(path)) texts.set(path, await this.service.rawOf(path));
          const raw = texts.get(path), { location, mode } = this.service.locate(root, raw);
          next.set(root.id, Object.freeze({ ...location, path, mode, documentHash: typeof raw === "string" ? digest(raw) : "", deleted: typeof raw !== "string" }));
          if (typeof raw === "string") { if (!byPath.has(path)) byPath.set(path, new Set()); byPath.get(path).add(root.id); }
        }
        let changed = false;
        for (const [path, raw] of texts) if (typeof raw === "string" && commentable(path)) { const before = this.documents.get(path); if (this.remember(path, raw, false) !== before) changed = true; }
        const signature = map => JSON.stringify([...map].map(([id, entry]) => [id, entry.status, entry.path, entry.from, entry.to, entry.documentHash, entry.line, entry.lastLine]));
        changed ||= signature(next) !== signature(this.locations) || JSON.stringify([...byPath].map(([path, ids]) => [path, [...ids].sort()])) !== JSON.stringify([...this.pathTopics].map(([path, ids]) => [path, [...ids].sort()]));
        this.locations = next; this.pathTopics = byPath;
        if (changed) this.bump();
      } while (this.pending && !this.disposed);
    })().finally(() => { this.running = null; });
    return this.running;
  }
  query(filters = {}) {
    if (!this.healthy()) return [];
    const path = typeof filters?.path === "string" ? filters.path : "", text = typeof filters?.text === "string" ? filters.text : "";
    return discussionTopics({ comments: this.store.list(), actor: PERSON, members: [], location: id => this.location(id), archived: () => false, hidden: () => null, admins: [] }, { path, text });
  }
  rootFor(id) {
    const root = this.service?.rootOf(id);
    if (!root || conflictsOf(root).some(field => !TEXT_FIELDS.includes(field))) return null;
    return root;
  }
  revision(kind, id) {
    const root = kind === "document" ? this.rootFor(id) : null;
    if (!root) throw new Error("The comment topic is unavailable or conflicted.");
    const doc = this.documents.get(this.service.pathOf(root));
    return { expectedTopicHeads: [...root.heads], ...(doc ? { expectedSourceHash: doc.documentHash } : {}) };
  }
  canWrite(kind, id) { return kind === "document" && this.healthy() && Boolean(this.rootFor(id)); }
  async capture({ path, expectedHash, from = 0, to = 0, mode = "text" } = {}) {
    const file = this.healthy() && commentable(path) ? this.service.page(path) : null;
    if (!file) throw new Error("Save and reindex the document before capturing a comment.");
    const raw = await this.app.vault.read(file);
    if (digest(raw) !== expectedHash) throw new Error("Source changed before capturing the comment.");
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) throw new Error("Selection is outside the saved document.");
    this.remember(path, raw, true);
    if (from === to) return captureAnchor(path, raw, { from: 0, to: 0 });
    const text = normalized(raw);
    if (to > text.length) throw new Error("Selection is outside the saved document.");
    const anchor = captureAnchor(path, raw, { from, to: legacyEnd(text, from, to) });
    this.captures.set(captureKey(anchor), { range: captureRange(raw, anchor, { from, to, mode: mode === "structure" ? "structure" : "text" }), origin: captureOrigin(raw, { state: "range", from, to }) });
    if (this.captures.size > 32) this.captures.delete(this.captures.keys().next().value);
    return anchor;
  }
  async originFor(root) {
    const raw = await this.service.rawOf(this.service.pathOf(root));
    if (typeof raw !== "string") return null;
    if (root.values.anchor.kind === "document") return captureOrigin(raw, { state: "document" });
    const { location } = this.service.locate(root, raw);
    return location.status === "attached" && location.to > location.from ? captureOrigin(raw, { state: "range", from: location.from, to: location.to })
      : captureOrigin(raw, { state: "detached", line: Number.isInteger(location.lastLine) ? location.lastLine : 0 });
  }
  async add({ topicKind, topicId = "", text, parentId = "", anchor = null, expectedSourceHash, expectedTopicHeads } = {}) {
    if (topicKind !== "document") throw new Error("Unknown comment topic.");
    if (!this.healthy()) throw new Error("Comments are not available yet.");
    if (typeof text !== "string" || !text.trim()) throw new Error("Write the comment's text.");
    const id = newId();
    if (!topicId) {
      if (parentId) throw new Error("A new document thread cannot have a parent.");
      validateAnchor(anchor);
      const file = commentable(anchor.path) ? this.service.page(anchor.path) : null;
      if (!file) throw new Error("Save and reindex the document before capturing a comment.");
      const raw = await this.app.vault.read(file);
      if (expectedSourceHash && digest(raw) !== expectedSourceHash) throw new Error("Source revision changed. Refresh before commenting.");
      const key = captureKey(anchor), kept = this.captures.get(key);
      const origin = kept?.origin || captureOrigin(raw, anchor.kind === "range" ? { state: "range", from: anchor.from, to: anchor.to } : { state: "document" });
      await this.store.append(id, { documentId: id, text, resolved: false, deleted: false, anchor, origin, authors: [PERSON], ...(kept?.range ? { range: kept.range } : {}) });
      this.captures.delete(key);
    } else {
      const root = this.rootFor(topicId);
      if (!root || !sameHeads(root.heads, expectedTopicHeads || [])) throw new Error("Document thread changed. Review it before replying.");
      const parent = parentId ? this.store.get(parentId) : root;
      if (!parent || parent.values.documentId !== topicId) throw new Error("Reply target changed. Review before replying.");
      const origin = await this.originFor(root);
      if (!origin) throw coded("The thread's note is gone; a reply needs the note.", "CONFLICT");
      await this.store.append(id, { documentId: topicId, parentId: parent.id, text, deleted: false, origin, authors: [PERSON] });
    }
    this.schedule(0);
    return { id, heads: [...(this.store.get(id)?.heads || [])] };
  }
  async write(id, patch, expectedHeads) {
    const record = this.store?.get(id);
    if (!record || !Array.isArray(expectedHeads)) throw new Error("Query the comment and provide expectedHeads.");
    if (!sameHeads(record.heads, expectedHeads)) throw coded("This comment changed. Read the thread again.", "CONFLICT");
    const change = Object.fromEntries(Object.entries(patch).filter(([key, value]) => record.values[key] !== value || Object.hasOwn(record.conflicts || {}, key)));
    if (Object.keys(change).length) await this.store.append(id, { ...change, authors: [PERSON] }, { parents: record.heads });
    this.schedule(0);
    return { id };
  }
  async edit(id, patch, options = {}) {
    const keys = Object.keys(patch || {});
    if (!keys.length || keys.some(key => !TEXT_FIELDS.includes(key))) throw new Error("Comment edits support text and deleted only.");
    if (Object.hasOwn(patch, "text") && (typeof patch.text !== "string" || !patch.text.trim())) throw new Error("Write the comment's text.");
    if (Object.hasOwn(patch, "deleted") && typeof patch.deleted !== "boolean") throw new Error("Comment edits support text and deleted only.");
    return this.write(id, patch, options?.expectedHeads);
  }
  async resolve(id, resolved, options = {}) {
    if (!this.service?.rootOf(id) || typeof resolved !== "boolean" || !Array.isArray(options?.expectedHeads)) throw new Error("Resolve a root comment with explicit expectedHeads.");
    return this.write(id, { resolved }, options.expectedHeads);
  }
  async remove(id, options = {}) { return this.write(id, { deleted: true }, options?.expectedHeads); }
  attribution(record) {
    const values = record?.values;
    return Array.isArray(values?.authors) && values.authors.length && values.agent ? { authors: values.authors.filter(author => author !== PERSON), agent: values.agent } : null;
  }
  threads(filters) { return this.service.threads(filters); }
  thread(id) { return this.service.thread(id); }
  pathThreads(path) { return this.service.pathThreads(path); }
  threadsRevision() { return this.service?.threadsRevision() ?? ""; }
}

function personalAdapter(plugin) {
  return Object.freeze({
    edition: "personal",
    host: "orbit-personal",
    board: false,
    purge: false,
    deviceKey: "orbit-personal-comments-show-resolved",
    service: () => plugin.disposed || !plugin.commentInterface?.healthy() ? null : plugin.commentInterface.api(),
    can: () => true,
    text: key => key === "replying-to" ? "" : undefined,
    get catalogs() { return [require("../../../../orbit-core/locales/personal/comments-ui")]; },
    events: Object.freeze({ thread: Object.freeze([EVENT]), sidebar: Object.freeze([EVENT]), posted: Object.freeze([EVENT]), service: Object.freeze([EVENT]), legacy: Object.freeze([EVENT]) }),
    store: ROOT,
    hidden: path => !commentable(path),
    loadSettings: () => ({ ...(plugin.settings?.comments || {}) }),
    saveSettings: values => plugin.updateSettings({ comments: values }),
    openHistory: (path, options) => plugin.openHistory(path, options),
    settingsTab: () => null,
  });
}

class PersonalComments extends CommentsCorePlugin {
  constructor(plugin) { super(plugin.app, plugin.manifest); this.host = plugin; this.adapter = plugin.commentsAdapter || personalAdapter(plugin); }
}

module.exports = { CommentInterface, PersonalComments, personalAdapter, commentable };
