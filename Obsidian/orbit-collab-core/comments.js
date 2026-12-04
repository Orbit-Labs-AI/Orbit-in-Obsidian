"use strict";

const { validateFields } = require("../orbit-core/collab/core-constants");
const { newId } = require("../orbit-core/runtime/ids");
const { validLogin } = require("../orbit-core/runtime/login");
const { digest } = require("./markdown");
const { canEdit, assertCanEdit } = require("./permissions");
const { captureAnchor, resolveAnchor, validateAnchor, commentTopic, normalized, lineAt, anchorHash, canonical, archivedNote } = require("./comment-anchor");
const { AnchorHints, makeHint } = require("./anchor-hints");
const { quoteMarkdown } = require("./excerpt");
const { reactionSummary } = require("../orbit-core/comments/comment-reactions");
const { place } = require("./store-layout");
const { deviceIdOf } = require("./account-state");
const { createLogger } = require("./diagnostics");
const { discussionTopics, recentDeletion, adminAccess, adminsOf, UNDO_MS } = require("../orbit-core/comments/comment-topics");
const agentIdentity = () => require("./agent-identity");
const documentStates = () => require("../orbit-core/collab/document-state");
const origins = () => require("./comment-origin");
const anchorFollow = () => require("../orbit-core/collab/anchor-follow");
const selectors = () => require("./comment-selector");
const readModel = () => require("./comment-read-model");
const LOCATION_CACHE_PLUGIN = "orbit-comments", LOCATION_CACHE_NAME = "comment-locations", LOCATION_CACHE_VERSION = 1;
const REMOVED_HINT_BACKOFF_MS = 60000, REMOVED_HINT_BACKOFF_MAX_MS = 3600000, REMOVED_HINT_MEMORY_MS = 3600000, QUERY_CACHE_ENTRIES = 16;
const QUERY_FILTERS = Object.freeze(["path", "member", "text"]);
const LOCATION_INTERNAL_FIELDS = new Set(["anchor", "key"]);
const CACHED_LOCATION_STATUSES = new Set(["attached", "detached", "ambiguous"]), CACHED_OFFSET_MAX = 1048576;
function cachedLocation(entry) {
  if (!entry || typeof entry !== "object" || !CACHED_LOCATION_STATUSES.has(entry.status)) return false;
  if (![entry.path, entry.documentHash, entry.anchor, entry.key].every(value => typeof value === "string")) return false;
  if (entry.status !== "attached") return true;
  return [entry.from, entry.to, entry.line].every(Number.isInteger) && entry.from >= 0 && entry.to >= entry.from && entry.to <= CACHED_OFFSET_MAX && entry.line >= 0;
}
const clone = value => JSON.parse(JSON.stringify(value));
const conflict = record => Object.keys(record?.conflicts || {}).length > 0;
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const heads = (actual, expected) => Array.isArray(expected) && equal([...(actual || [])].sort(), [...expected].sort());
const reviewedOptions = options => ({ ...options, ...Object.fromEntries(["expectedHeads", "expectedTopicHeads", "expectedParentHeads"].filter(key => Array.isArray(options[key])).map(key => [key, [...options[key]]])) });
const LIFECYCLE_FIELDS = Object.freeze(["resolved", "deleted"]);
const CAPTURED_RANGES_MAX = 64, CAPTURED_RANGE_MS = 3600000;
const HINT_DELAY = 2000, HINT_INTERVAL = 10000, CONFIRM_MS = 5000, QUIET_MS = 600000, DEVICE_KEY = "orbit-comments-device";
const RETIRED_MS = 30 * 864e5, DAY = 864e5;
const DEVICE_RECORD = /^([a-z0-9-]{1,39})--([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/;
const locationViews = new WeakMap();
function published(entry) {
  const known = locationViews.get(entry);
  if (known) return known;
  const view = {};
  for (const [field, value] of Object.entries(entry)) if (!LOCATION_INTERNAL_FIELDS.has(field)) view[field] = value;
  Object.freeze(view);
  locationViews.set(entry, view);
  return view;
}
const anchorIdentities = new WeakMap();
function anchorIdentity(anchor) {
  if (!anchor || typeof anchor !== "object") return "";
  const signature = anchorSignature(anchor), known = anchorIdentities.get(anchor);
  if (known?.signature === signature) return known.hash;
  let hash;
  try { hash = anchorHash(anchor); } catch { hash = digest(signature); }
  anchorIdentities.set(anchor, { signature, hash });
  return hash;
}
const sameHeadList = (a, b) => a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((head, index) => head === b[index]));
const sameRecordList = (a, b) => a.length === b.length && a.every((record, index) => record === b[index] || (record.id === b[index].id && sameHeadList(record.heads, b[index].heads)));
const lastChangeOf = (root, field) => Date.parse([...(root?.history || [])].reverse().find(event => Object.hasOwn(event?.patch || {}, field))?.at || "");
const anchorChangedAt = root => lastChangeOf(root, "anchor");
const anchorJsonCache = new WeakMap();
function anchorSignature(anchor) {
  if (!anchor || typeof anchor !== "object") return JSON.stringify(anchor);
  const hit = anchorJsonCache.get(anchor);
  if (hit && hit.from === anchor.from && hit.to === anchor.to && hit.documentHash === anchor.documentHash
    && hit.textHash === anchor.textHash && hit.path === anchor.path && hit.quote === anchor.quote
    && hit.prefix === anchor.prefix && hit.suffix === anchor.suffix && hit.documentKey === anchor.documentKey
    && hit.kind === anchor.kind) {
    return hit.json;
  }
  const json = JSON.stringify(anchor);
  anchorJsonCache.set(anchor, {
    from: anchor.from, to: anchor.to, documentHash: anchor.documentHash, textHash: anchor.textHash,
    path: anchor.path, quote: anchor.quote, prefix: anchor.prefix, suffix: anchor.suffix,
    documentKey: anchor.documentKey, kind: anchor.kind, json,
  });
  return json;
}
function samePublishedLocation(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.status === b.status && a.path === b.path && a.documentHash === b.documentHash
    && a.from === b.from && a.to === b.to && a.line === b.line && a.lastLine === b.lastLine
    && a.exact === b.exact && a.strong === b.strong && a.deleted === b.deleted
    && a.quote === b.quote && a.at === b.at && a.by === b.by && a.via === b.via && a.mode === b.mode
    && (a.fallback?.level || "") === (b.fallback?.level || "") && a.fallback?.line === b.fallback?.line && a.fallback?.from === b.fallback?.from && a.fallback?.to === b.fallback?.to
    && anchorFollow().followKey(a.follow) === anchorFollow().followKey(b.follow);
}

class CommentsService {
  constructor(plugin) {
    this.version = 1; this.plugin = plugin; this.app = plugin.app;
    this.bindings = new Map(); this.locations = new Map(); this.disposed = false;
    this.hints = new AnchorHints(this.app, {
      onChange: () => this.schedule(),
      onRemoved: hint => this.hintRemovedElsewhere(hint),
      onError: error => this.log().error("comments.hints-load-failed", error),
    });
    this.removedHints = new Map(); this.hintKeys = new Map(); this.cleanKey = ""; this.cleanRecheckAt = Infinity;
    this.locationCacheRead = null; this.locationCacheHandle = null; this.queryCache = null; this.queryEpoch = 0;
    this.hintQueue = new Map(); this.hintWritten = new Map(); this.confirmations = new Map(); this.lastLines = new Map();
    this.chosen = new Map();
    this.lifecycleWrites = new Map();
    this.pathTopics = new Map(); this.locationsVersion = 0;
    this.shownTexts = new Map();
    this.capturedRanges = new Map();
  }
  get workspace() { return this.plugin.workspaceService; }
  get journal() { return this.plugin.journal; }
  index() {
    let revision = null;
    try { revision = typeof this.journal.revision === "function" ? this.journal.revision() : null; } catch { revision = null; }
    if (revision !== null && this.listing?.revision === revision) return this.listing;
    const comments = this.journal.list("comment"), reactions = this.journal.list("reaction"), records = new Map(), reactionsOf = new Map(), roots = [];
    for (const record of comments) {
      records.set(record.id, record);
      if (record.values.documentId === record.id && !record.values.parentId && !conflict(record)) roots.push(record);
    }
    for (const record of reactions) {
      const id = record.values?.commentId;
      if (reactionsOf.has(id)) reactionsOf.get(id).push(record); else reactionsOf.set(id, [record]);
    }
    const previous = this.listing;
    const unchanged = Boolean(previous) && sameRecordList(previous.comments, comments) && sameRecordList(previous.reactions, reactions);
    const listing = { revision, comments, reactions, records, reactionsOf, roots, commentsRevision: unchanged ? previous.commentsRevision : (previous?.commentsRevision || 0) + 1 };
    let signature = null;
    Object.defineProperty(listing, "signature", { enumerable: true, get: () => (signature ??= [...comments, ...reactions].map(record => `${record.id}:${(record.heads || []).join(",")}`).join("|")) });
    return (this.listing = listing);
  }
  get commentsRevision() { return this.index().commentsRevision; }
  read(file) { const vault = this.app.vault; return typeof vault.cachedRead === "function" ? vault.cachedRead(file) : vault.read(file); }
  log() { return (this.logger ||= createLogger(this.app, { plugin: "orbit-comments" })); }
  start() {
    if (this.started || this.disposed) return;
    this.started = true;
    this.refs = ["orbit-workspace:changed", "orbit-collab:changed", "orbit-identity:changed", "orbit-moves:changed", "orbit-identity:lifecycle"].map(event => this.app.workspace.on(event, () => this.schedule()));
    const vault = this.app.vault;
    if (typeof vault?.on === "function") {
      this.fileRefs = [
        vault.on("create", file => this.hints.changed(file?.path)),
        vault.on("modify", file => this.hints.changed(file?.path)),
        vault.on("delete", file => this.hints.changed(file?.path, true)),
        vault.on("rename", (file, oldPath) => { this.hints.changed(oldPath, true); this.hints.changed(file?.path); }),
      ];
      for (const ref of this.fileRefs) this.plugin.registerEvent(ref);
    }
    for (const ref of this.refs) this.plugin.registerEvent(ref);
    void this.hints.load();
    this.schedule();
  }
  schedule() {
    if (this.disposed) return;
    this.queryEpoch++;
    clearTimeout(this.timer); this.timer = setTimeout(() => { void this.refresh().catch(error => this.log().error("comments.refresh-failed", error)); }, 150);
  }
  locationCache() {
    const account = this.plugin.getActor?.();
    if (!validLogin(account)) return null;
    if (this.locationCacheHandle && this.locationCacheAccount === account) return this.locationCacheHandle;
    if (this.locationCacheHandle) { try { void Promise.resolve(this.locationCacheHandle.dispose()).catch(() => {}); } catch {} }
    this.locationCacheAccount = account;
    try { this.locationCacheHandle = require("../orbit-core/storage/view-snapshot").fileSnapshot(this.app, { plugin: LOCATION_CACHE_PLUGIN, name: LOCATION_CACHE_NAME, version: LOCATION_CACHE_VERSION, account, device: this.deviceId() }); }
    catch { this.locationCacheHandle = null; }
    return this.locationCacheHandle;
  }
  async readLocationCache() {
    const cache = this.locationCache();
    if (!cache) return;
    let stored = null;
    try { stored = await cache.read(); } catch { stored = null; }
    const entries = Array.isArray(stored?.model?.entries) ? stored.model.entries : [];
    for (const item of entries) {
      if (this.disposed) return;
      if (!Array.isArray(item) || typeof item[0] !== "string" || !item[1] || typeof item[1] !== "object" || this.locations.has(item[0])) continue;
      if (cachedLocation(item[1])) this.locations.set(item[0], Object.freeze({ ...item[1] }));
    }
  }
  writeLocationCache() {
    const cache = this.locationCache();
    if (!cache || this.disposed) return;
    cache.write({ entries: [...this.locations].map(([id, entry]) => [id, { ...entry }]) });
  }
  visiblePaths() {
    const paths = new Set();
    try {
      const { leafVisible } = require("../orbit-core/runtime/visibility");
      for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
        const filePath = leaf?.view?.file?.path;
        if (typeof filePath === "string" && leafVisible(leaf.view)) paths.add(filePath);
      }
    } catch { return paths; }
    return paths;
  }
  hintsKey(topicId) {
    const revision = this.hints.revision(topicId), known = this.hintKeys.get(topicId);
    if (known?.revision === revision) return known.key;
    const key = this.hints.get(topicId).map(hint => `${hint.writer}/${hint.device}/${hint.at}/${hint.anchorHash}/${hint.documentHash}/${hint.from}/${hint.to}/${hint.source}`).sort().join("|");
    this.hintKeys.set(topicId, { revision, key });
    return key;
  }
  hintRemovedElsewhere(hint) {
    if (this.disposed || !hint) return;
    let device = "";
    try { device = this.deviceId(); } catch { device = ""; }
    if (hint.writer !== this.plugin.getActor?.() || hint.device !== device) return;
    const now = Date.now(), previous = this.removedHints.get(hint.topicId);
    const count = previous && now - previous.at < REMOVED_HINT_MEMORY_MS ? previous.count + 1 : 1;
    this.removedHints.set(hint.topicId, { at: now, count });
  }
  removedHintWait(topicId, now = Date.now()) {
    const removed = this.removedHints.get(topicId);
    if (!removed) return 0;
    if (now - removed.at >= REMOVED_HINT_MEMORY_MS) { this.removedHints.delete(topicId); return 0; }
    return Math.max(0, removed.at + Math.min(REMOVED_HINT_BACKOFF_MAX_MS, REMOVED_HINT_BACKOFF_MS * 2 ** (removed.count - 1)) - now);
  }
  movedPath(path) {
    try {
      const moves = this.plugin.moves || this.plugin.api?.moves; const found = typeof moves?.resolve === "function" ? moves.resolve(path) : null;
      if (typeof found === "string" && found) return found;
      const status = this.lifecycleStatus(path);
      return status?.state === "moved" && typeof status.path === "string" && status.path !== path ? status.path : null;
    } catch { return null; }
  }
  lifecycleStatus(path) {
    try {
      const lifecycle = this.plugin.lifecycle || this.plugin.api?.documentLifecycle;
      const status = typeof path === "string" && path && typeof lifecycle?.status === "function" ? lifecycle.status(path) : null;
      return status && typeof status.state === "string" ? status : null;
    } catch { return null; }
  }
  documentDeleted(id, anchor = this.journal.get("comment", id)?.values.anchor) {
    if (!anchor?.path) return null;
    for (const path of [...new Set([this.bindings.get(id)?.path, anchor.path].filter(Boolean))]) {
      const status = this.lifecycleStatus(path);
      if (status?.state === "deleted") return { path: status.path || path, at: status.at ?? null, by: status.by || null, commit: status.commit || null };
    }
    return null;
  }
  document(path) {
    const doc = typeof path === "string" && this.healthy() ? this.workspace.documents.get(path) : null;
    return doc && this.validDocument(doc) ? { path: doc.source.path, documentHash: doc.source.documentHash, documentKey: doc.documentKey } : null;
  }
  topicsOn(path) { return [...(this.pathTopics.get(path) || [])]; }
  healthy() { return !this.disposed && !this.plugin.disposed && !this.workspace.scopeError && !this.workspace.diagnostics.length && !this.journal.errors().length && this.plugin.settingsTrusted !== false; }
  sourcesReady() {
    if (this.plugin.extension?.ready === false) return false;
    const revision = this.workspace?.revision;
    return typeof revision !== "number" || revision > 0;
  }
  sourceText(path) { return this.shownTexts.get(path) || null; }
  keepShownTexts(pass, shown) {
    const kept = new Map();
    for (const text of pass.texts.values()) if (shown.has(text.path)) kept.set(text.path, Object.freeze({ hash: text.hash, text: text.norm }));
    for (const [path, entry] of this.shownTexts) if (shown.has(path) && !kept.has(path)) kept.set(path, entry);
    this.shownTexts = kept;
  }
  buildDocLookup() {
    const wsRev = typeof this.workspace?.revision === "number" ? this.workspace.revision : null;
    const docsMap = this.workspace.documents;
    if (wsRev !== null && this._docLookup && this._docLookup.revision === wsRev && this._docLookup.docsMap === docsMap && this._docLookup.size === docsMap.size) {
      return this._docLookup;
    }
    const byKey = new Map(), byFile = new Map();
    for (const doc of docsMap.values()) {
      if (doc.file) byFile.set(doc.file, doc);
      if (doc.documentKey) {
        let arr = byKey.get(doc.documentKey);
        if (!arr) { arr = []; byKey.set(doc.documentKey, arr); }
        arr.push(doc);
      }
    }
    const lookup = { revision: wsRev, docsMap, size: docsMap.size, byKey, byFile };
    if (wsRev !== null) this._docLookup = lookup;
    return lookup;
  }
  clearConfirmation(id) {
    const prev = this.confirmations.get(id);
    if (prev?.timer) clearTimeout(prev.timer);
    this.confirmations.delete(id);
  }
  locate(id, anchor, docLookup = null) {
    if (!this.healthy() || !anchor) return { status: "detached" };
    const signature = anchorSignature(anchor), binding = this.bindings.get(id);
    if (anchor.documentKey) {
      const lookup = docLookup || this.buildDocLookup();
      const matches = lookup.byKey.get(anchor.documentKey) || [];
      if (matches.length > 1) return { status: "ambiguous" };
      if (matches.length === 1 && (!binding || binding.signature !== signature || binding.file === matches[0].file)) {
        const doc = matches[0];
        if (this.validDocument(doc)) { this.bindings.set(id, { signature, file: doc.file, path: doc.source.path }); return { status: "located", doc }; }
      }
    } else if (binding?.signature === signature) {
      const byPath = binding.path ? this.workspace.documents.get(binding.path) : null;
      const doc = byPath?.file === binding.file ? byPath : (docLookup || this.buildDocLookup()).byFile.get(binding.file);
      if (doc && this.validDocument(doc)) return { status: "located", doc };
      const moved = binding.path ? this.movedPath(binding.path) : null, next = moved && moved !== binding.path ? this.workspace.documents.get(moved) : null;
      if (next && this.validDocument(next)) { this.bindings.set(id, { signature, file: next.file, path: next.source.path }); return { status: "located", doc: next }; }
      if (this.app.vault.getAbstractFileByPath(binding.file?.path) === binding.file) return { status: "detached" };
      this.bindings.delete(id);
      return this.locate(id, anchor, docLookup);
    } else {
      const moved = this.workspace.documents.has(anchor.path) ? null : this.movedPath(anchor.path);
      const doc = this.workspace.documents.get(anchor.path) || (moved ? this.workspace.documents.get(moved) : null);
      if (doc && this.validDocument(doc)) {
        this.bindings.set(id, { signature, file: doc.file, path: doc.source.path }); return { status: "located", doc };
      }
    }
    return { status: "detached" };
  }
  validDocument(doc) {
    return doc.file.path === doc.source.path && this.app.vault.getAbstractFileByPath(doc.source.path) === doc.file && this.workspace.allowedSource(doc.source.path);
  }
  sourceFor(values, id) {
    const root = values.parentId ? this.journal.get("comment", values.documentId) : { id, values };
    if (!root || conflict(root)) return null;
    return this.locate(root.id, root.values.anchor).doc || null;
  }
  journalSource(values, id) {
    const doc = this.sourceFor(values, id);
    if (doc) return doc;
    const owner = this.lifecycleWrites.get(id);
    return owner ? { id: values.documentId, values: { owner, permission: "owner" }, conflicts: {} } : null;
  }
  location(id) {
    if (!this.healthy()) { const cached = this.locations.get(id); return cached ? published(cached) : { status: "detached" }; }
    const root = this.journal.get("comment", id);
    const found = this.locate(id, root?.values.anchor);
    if (!found.doc) {
      const deleted = found.status === "detached" && this.healthy() ? this.documentDeleted(id, root?.values.anchor) : null;
      return deleted ? { status: "deleted", path: deleted.path, at: deleted.at, by: deleted.by } : { status: found.status };
    }
    const cached = this.locations.get(id);
    if (!cached || cached.documentHash !== found.doc.source.documentHash || cached.path !== found.doc.source.path || cached.anchor !== anchorIdentity(root.values.anchor)) return { status: "pending", path: found.doc.source.path };
    return published(cached);
  }
  hintsFor(root, doc, memberSet = null) {
    const rawHints = this.hints.get(root.id);
    if (!rawHints.length) return rawHints;
    const key = root.values.anchor?.documentKey || "";
    const allowedMembers = memberSet || (() => {
      const list = this.plugin.getMembers?.() || [];
      return list.length ? new Set(list.map(member => member?.id)) : null;
    })();
    return rawHints.filter(hint => (!key || !hint.documentKey || hint.documentKey === key)
      && (!allowedMembers || allowedMembers.has(hint.writer)) && canEdit(doc, hint.writer));
  }
  deviceId() {
    if (this.device) return this.device;
    let stored = "";
    try { stored = String(this.app.loadLocalStorage?.(DEVICE_KEY) || ""); } catch { stored = ""; }
    if (!/^[0-9a-f]{8}$/.test(stored)) stored = "";
    const identity = deviceIdOf(this.app), id = identity ? identity.replace(/-/g, "").slice(0, 8) : stored || newId().replace(/-/g, "").slice(0, 8);
    if (stored && stored !== id) this.formerDevice = stored;
    if (stored !== id) { try { this.app.saveLocalStorage?.(DEVICE_KEY, id); } catch {} }
    return (this.device = id);
  }
  canHint(topicId) {
    const root = this.journal.get("comment", topicId), doc = root ? this.locate(topicId, root.values.anchor).doc : null;
    return Boolean(doc && this.healthy() && canEdit(doc, this.plugin.getActor?.()));
  }
  async refresh({ scan = false } = {}) {
    if (scan) await this.workspace.scan();
    if (this.running) { this.pending = true; return this.running; }
    this.running = (async () => {
      if (this.started && !this.locationCacheRead && this.locationCache()) this.locationCacheRead = this.readLocationCache();
      await Promise.all([this.locationCacheRead, this.hints.loading]);
      do {
        this.pending = false;
        if (!this.healthy() || !this.sourcesReady()) return;
        if (this.hints.failed) void this.hints.load();
        const { roots } = this.index();
        const memberList = this.plugin.getMembers?.() || [];
        const members = memberList.map(member => member?.id).join(",");
        const memberSet = memberList.length ? new Set(memberList.map(member => member?.id)) : null;
        const docLookup = this.buildDocLookup(), shown = this.visiblePaths();
        const started = Date.now(), onScreen = [], elsewhere = [];
        for (const root of roots) {
          if (this.disposed) return;
          const found = this.locate(root.id, root.values.anchor, docLookup);
          if (found.doc) (shown.has(found.doc.source.path) ? onScreen : elsewhere).push({ root, doc: found.doc });
        }
        const pass = { next: new Map(), texts: new Map(), paths: new Map(), unreadable: new Set(), read: 0, rebuilt: false, members, memberSet };
        if (!await this.resolveThreads(onScreen, pass)) return;
        if (onScreen.length && elsewhere.length) this.publishLocations(pass, { partial: true });
        if (!await this.resolveThreads(elsewhere, pass)) return;
        const changed = this.publishLocations(pass, { partial: false });
        this.follower?.retain(roots.map(root => root.id));
        this.keepShownTexts(pass, shown);
        for (const id of [...this.confirmations.keys()]) if (!pass.next.has(id)) this.clearConfirmation(id);
        for (const map of [this.lastLines, this.hintWritten, this.chosen]) for (const id of [...map.keys()]) if (!pass.next.has(id)) map.delete(id);
        if (pass.read > 0) { const ms = Date.now() - started; if (ms >= 250) this.log().perf("comments.refresh", ms, { threads: roots.length, read: pass.read }); }
        if (changed || pass.rebuilt) this.writeLocationCache();
        void this.cleanHints().catch(error => this.log().error("comments.hints-clean-failed", error));
      } while (this.pending && !this.disposed);
    })().finally(() => { this.running = null; });
    return this.running;
  }
  async noteText(doc, pass) {
    if (pass.texts.has(doc.file)) return pass.texts.get(doc.file);
    if (pass.unreadable.has(doc.file)) return null;
    try {
      let raw = await this.read(doc.file);
      let actualHash = digest(raw);
      if (actualHash !== doc.source.documentHash) {
        raw = await this.app.vault.read(doc.file);
        actualHash = digest(raw);
      }
      const text = { raw, norm: normalized(raw), hash: actualHash, path: doc.source.path };
      pass.read++; pass.texts.set(doc.file, text);
      return text;
    } catch (error) {
      pass.unreadable.add(doc.file);
      this.log().error("comments.read-failed", error, { path: doc.source.path });
      return null;
    }
  }
  followerOf() {
    if (this.disposed) return null;
    return this.follower ||= anchorFollow().createAnchorFollower(this.app, { onCaughtUp: () => this.schedule(), perf: (name, ms, data) => { if (ms >= 250) this.log().perf(name, ms, data); }, onError: (error, data) => this.log().error("comments.follow-failed", error, data) });
  }
  async resolveThreads(threads, pass) {
    const follower = threads.length ? this.followerOf() : null;
    for (const { root, doc } of threads) {
      if (this.disposed) return false;
      const path = doc.source.path, hash = doc.source.documentHash, anchor = root.values.anchor;
      if (pass.paths.has(path)) pass.paths.get(path).push(root.id); else pass.paths.set(path, [root.id]);
      const mark = follower ? follower.mark(root.id) : "", extension = this.extensionOf(root), base = `${this.hintsKey(root.id)}:${pass.members}${mark ? `:${mark}` : ""}`;
      const key = extension ? `${base}:${extension.key}` : base, anchorId = anchorIdentity(anchor), cached = this.locations.get(root.id);
      const waiting = extension && !extension.range && extension.key.startsWith("?");
      if (cached && cached.documentHash === hash && cached.path === path && cached.anchor === anchorId && (cached.key === key || (waiting && (cached.key === base || cached.key === `${base}:${extension.key.slice(1)}`)))) {
        pass.next.set(root.id, cached);
        if (this.confirmations.has(root.id)) this.confirm(root, cached, doc, hash, pass.memberSet);
        continue;
      }
      const text = await this.noteText(doc, pass);
      if (!text || !this.healthy() || !this.validDocument(doc) || text.hash !== doc.source.documentHash) continue;
      const hints = this.hintsFor(root, doc, pass.memberSet);
      const result = await this.followed(root, doc, text, this.placeIn(root, text.raw, text.hash, hints, extension));
      if (!this.healthy()) continue;
      if (result.status === "attached") this.lastLines.set(root.id, result.line);
      else result.lastLine = result.fallback ? result.fallback.line : this.lastLines.get(root.id) ?? lineAt(text.norm, anchor.from);
      this.confirm(root, result, doc, text.hash, pass.memberSet, hints);
      pass.next.set(root.id, Object.freeze({ ...result, path, documentHash: text.hash, anchor: anchorId, key }));
      pass.rebuilt = true;
    }
    return !this.disposed;
  }
  async followed(root, doc, text, result) {
    if (result.status === "attached" && result.exact) return result;
    let follow = null;
    try { follow = await this.followerOf()?.follow(root, { path: doc.source.path, raw: text.raw, hash: text.hash }); }
    catch (error) { this.log().error("comments.follow-failed", error, { path: doc.source.path }); return result; }
    if (!follow || follow.state === "pending") return result;
    const { from, to, ...summary } = follow;
    if (follow.state === "not-followed") return { ...result, follow: summary };
    if (follow.state === "ended") return { status: "detached", follow: summary, ...(result.fallback ? { fallback: result.fallback } : {}) };
    return { status: "attached", from, to, line: lineAt(text.norm, from), exact: follow.state === "unchanged" && result.exact === true, quote: text.norm.slice(from, to), strong: true, follow: summary };
  }
  extensionOf(root) {
    const anchor = root?.values?.anchor;
    if (!anchor || anchor.kind !== "range" || !Array.isArray(root.history)) return null;
    const range = root.values.range;
    return range && range.anchor === anchorIdentity(anchor) ? { key: range.anchor, range } : null;
  }
  placeIn(root, raw, hash, hints, extension = this.extensionOf(root)) {
    const anchor = root.values.anchor, result = resolveAnchor(anchor, raw, hints, { documentHash: hash });
    if (!extension?.range || hints.some(hint => hint.source === "selected" && hint.anchorHash === anchorIdentity(anchor))) return result;
    return origins().resolveRange(extension.range, raw, result, { key: hash });
  }
  originAt(values, raw, doc, options) {
    const { captureOrigin } = origins();
    if (!values.parentId) {
      const anchor = values.anchor;
      if (anchor.kind !== "range") return captureOrigin(raw, { state: "document" });
      const range = this.rangeFor(anchor, options);
      return captureOrigin(raw, { state: "range", from: anchor.from, to: range ? anchor.from + range.length : anchor.to });
    }
    const root = this.journal.get("comment", values.documentId);
    if (!root || root.values.anchor?.kind !== "range") return captureOrigin(raw, { state: "document" });
    const place = this.placeIn(root, raw, digest(raw), this.hintsFor(root, doc));
    if (place.status === "attached" && place.to > place.from) return captureOrigin(raw, { state: "range", from: place.from, to: place.to });
    return captureOrigin(raw, { state: "detached", line: place.fallback?.line ?? this.lastLines.get(root.id) ?? 0 });
  }
  rangeFor(anchor, options = {}) {
    if (!anchor || anchor.kind !== "range") return null;
    const candidate = options.range || this.capturedRange(anchor);
    if (!candidate) return null;
    origins().validateRange(candidate);
    return candidate.anchor === anchorHash(anchor) && candidate.start.offset === anchor.from ? candidate : null;
  }
  placementOf(values, previous, patch, raw, doc, options) {
    if (options.agent !== undefined && options.agent !== null) agentIdentity().validateAgent(options.agent);
    if (!previous && values.documentId && raw !== null) patch.origin = this.originAt(values, raw, doc, options);
    const range = patch.anchor ? this.rangeFor(patch.anchor, options) : null;
    if (range && values.documentId && !values.parentId) patch.range = range;
    for (const field of ["origin", "range"]) if (Object.hasOwn(patch, field)) values[field] = patch[field];
  }
  publishLocations(pass, { partial }) {
    let changed = false;
    if (partial) {
      for (const [id, entry] of pass.next) {
        const old = this.locations.get(id);
        if (old === entry) continue;
        changed ||= !old || !samePublishedLocation(old, entry);
        this.locations.set(id, entry);
      }
      for (const [path, ids] of pass.paths) this.pathTopics.set(path, [...ids]);
    } else {
      changed = pass.next.size !== this.locations.size;
      for (const [id, entry] of pass.next) {
        if (changed) break;
        const old = this.locations.get(id);
        changed = !old || !samePublishedLocation(old, entry);
      }
      this.locations = pass.next; this.pathTopics = pass.paths;
    }
    if (changed) { this.locationsVersion++; this.queryEpoch++; this.app.workspace.trigger("orbit-comments:changed"); }
    return changed;
  }
  async cleanHints() {
    const actor = this.plugin.getActor?.(), device = this.deviceId();
    if (this.cleaning || this.disposed || !this.healthy() || !validLogin(actor)) return;
    const listing = this.index(), now = Date.now();
    const cleanKey = `${this.hints.version}:${listing.commentsRevision}:${actor}:${device}:${this.formerDevice || ""}`;
    if (cleanKey === this.cleanKey && now < this.cleanRecheckAt) return;
    this.cleaning = true;
    let removed = false, recheckAt = now + DAY;
    try {
      if (this.formerDevice) await this.adoptHints(actor, device);
      const { records } = listing, known = this.knownDevices();
      for (const [topicId, files] of [...this.hints.byTopic]) {
        const hints = [...files.values()], root = records.get(topicId) || null;
        let cold = false, hidden = null;
        if (!root) { try { cold = this.journal.isCold?.("comment", topicId) === true; } catch { cold = false; } }
        if (!root && !cold) { try { hidden = this.journal.hidden?.("comment", topicId) || null; } catch { hidden = null; } }
        const revision = root?.values.anchor?.kind === "range" ? anchorIdentity(root.values.anchor) : "";
        const chosen = hints.filter(hint => hint.source === "selected" && hint.anchorHash === revision).map(hint => hint.at).sort().at(-1);
        const hiddenAt = Date.parse(hidden?.at || ""), undoable = Boolean(hidden) && !(hiddenAt + UNDO_MS < now);
        if (undoable && Number.isFinite(hiddenAt)) recheckAt = Math.min(recheckAt, hiddenAt + UNDO_MS + 1);
        const revisedAt = root ? anchorChangedAt(root) : NaN, resolvedAt = root?.values.resolved ? lastChangeOf(root, "resolved") : NaN;
        for (const hint of hints) {
          const own = hint.writer === actor && hint.device === device, writtenAt = Date.parse(hint.at);
          const before = moment => own || (Number.isFinite(moment) && Number.isFinite(writtenAt) && writtenAt < moment);
          const aged = Number.isFinite(writtenAt) && now - writtenAt > RETIRED_MS;
          const obsolete = root ? !revision || (revision !== hint.anchorHash && (before(revisedAt) || aged)) : hidden ? !undoable && (before(hiddenAt) || aged) : !cold && aged;
          const settled = (cold && (own || aged)) || (Boolean(root?.values.resolved) && before(resolvedAt)) || (chosen !== undefined && hint.anchorHash === revision && hint.at < chosen);
          const retired = Boolean(known) && !known.has(`${hint.writer}\0${hint.device}`) && aged;
          if ((obsolete || settled || retired) && !this.disposed) {
            if (await this.hints.remove(topicId, hint.writer, hint.device, { notify: false })) removed = true;
          }
        }
      }
      if (removed && !this.disposed) this.schedule();
    } finally {
      this.cleaning = false;
      this.cleanKey = removed ? "" : cleanKey;
      this.cleanRecheckAt = recheckAt;
    }
  }
  knownDevices() {
    let children = [];
    try { children = this.app.vault.getAbstractFileByPath?.(place("devices"))?.children || []; } catch { children = []; }
    const known = new Set();
    for (const child of Array.isArray(children) ? children : []) { const match = DEVICE_RECORD.exec(child?.name || ""); if (match) known.add(`${match[1]}\0${match[2]}`); }
    return known.size ? known : null;
  }
  async adoptHints(actor, device) {
    const former = this.formerDevice;
    let moved = false;
    for (const files of [...this.hints.byTopic.values()]) for (const hint of [...files.values()]) {
      if (hint.writer !== actor || hint.device !== former || this.disposed) continue;
      try {
        await this.hints.write({ ...hint, device });
        if (await this.hints.remove(hint.topicId, actor, former, { notify: false })) moved = true;
      } catch (error) { this.log().error("comments.hints-adopt-failed", error, { topicId: hint.topicId }); if (moved && !this.disposed) this.schedule(); return; }
    }
    this.formerDevice = "";
    if (moved && !this.disposed) this.schedule();
  }
  stampAfter(topicId, now = Date.now()) {
    const newest = Math.max(0, ...this.hints.get(topicId).map(hint => Date.parse(hint.at)).filter(Number.isFinite));
    return new Date(Math.min(Math.max(now, newest + 1), now + DAY)).toISOString();
  }
  confirm(root, result, doc, hash, memberSet = null, precomputedHints = null) {
    const device = this.deviceId(), rawHints = this.hints.get(root.id);
    const recent = rawHints.some(hint => hint.device !== device && Date.now() - Date.parse(hint.at) < QUIET_MS);
    if (result.status !== "attached" || result.exact || !result.strong || recent || root.values.resolved || root.values.anchor?.kind !== "range" || root.values.owner !== this.plugin.getActor()
      || this.reproducible(root, doc, result, precomputedHints || this.hintsFor(root, doc, memberSet))) { this.clearConfirmation(root.id); return; }
    const key = `${hash}:${result.from}:${result.to}`, seen = this.confirmations.get(root.id);
    if (seen?.key !== key) {
      if (seen?.timer) clearTimeout(seen.timer);
      const timer = setTimeout(() => {
        const cur = this.confirmations.get(root.id);
        if (cur && cur.timer === timer) cur.timer = null;
        this.schedule();
      }, CONFIRM_MS);
      this.confirmations.set(root.id, { key, count: 1, timer });
    } else if (++seen.count === 2) {
      if (seen.timer) { clearTimeout(seen.timer); seen.timer = null; }
      this.queueHint(root.id, { path: doc.source.path, documentHash: hash, from: result.from, to: result.to, source: "confirmed" }, 0);
    }
  }
  reproducible(root, doc, result, hints = this.hintsFor(root, doc)) {
    return result.status === "attached" && (result.exact || [root.values.anchor, ...hints].some(basis => basis.quote === result.quote));
  }
  noteMapped(topicId, { path, documentHash, from, to } = {}) {
    if (this.disposed || typeof path !== "string" || typeof documentHash !== "string" || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) return;
    const known = this.locations.get(topicId);
    if (known?.status === "attached" && known.exact && known.documentHash === documentHash && known.from === from && known.to === to) return;
    if (this.journal.get("comment", topicId)?.values.resolved) return;
    this.queueHint(topicId, { path, documentHash, from, to, source: "mapped" }, HINT_DELAY);
  }
  queueHint(topicId, target, delay) {
    clearTimeout(this.hintQueue.get(topicId)?.timer);
    target = { ...target, queuedAt: Date.now() };
    const wait = Math.max(delay, (this.hintWritten.get(topicId) || 0) + HINT_INTERVAL - Date.now(), this.removedHintWait(topicId));
    if (target.source === "confirmed" && this.hintQueue.get(topicId)?.target.source === "mapped") return;
    const timer = setTimeout(() => { this.hintQueue.delete(topicId); void this.persistHint(topicId, target).catch(() => {}); }, wait);
    this.hintQueue.set(topicId, { target, timer });
  }
  async persistHint(topicId, target) {
    const actor = this.plugin.getActor?.();
    if (this.disposed || !this.healthy() || !validLogin(actor)) return false;
    const root = this.journal.get("comment", topicId);
    if (!root || conflict(root) || root.values.parentId || root.values.documentId !== topicId || root.values.anchor?.kind !== "range" || root.values.resolved) return false;
    if (Number(target.queuedAt) <= (this.chosen.get(topicId) || 0)) return false;
    const doc = this.locate(topicId, root.values.anchor).doc;
    if (!doc || !this.validDocument(doc) || doc.source.path !== target.path || !canEdit(doc, actor)) return false;
    const raw = await this.app.vault.read(doc.file);
    if (this.disposed || digest(raw) !== target.documentHash) return false;
    const device = this.deviceId(), revision = anchorHash(root.values.anchor);
    const own = this.hints.get(topicId).find(item => item.writer === actor && item.device === device && item.anchorHash === revision);
    const others = this.hintsFor(root, doc).filter(item => item !== own), current = resolveAnchor(root.values.anchor, raw, others, { documentHash: target.documentHash });
    if (current.from === target.from && current.to === target.to && this.reproducible(root, doc, current, others)) {
      if (own) { await this.hints.remove(topicId, actor, device); this.schedule(); }
      return false;
    }
    const source = own?.source === "selected" ? "selected" : target.source === "confirmed" ? "confirmed" : "mapped";
    let hint = makeHint({ topicId, writer: actor, device, source, anchor: root.values.anchor, at: this.stampAfter(topicId),
      path: doc.source.path, documentKey: doc.documentKey || "", raw, from: target.from, to: target.to });
    if (!hint) return false;
    if (own && ["source", "quote", "prefix", "suffix", "path", "documentKey"].every(key => own[key] === hint[key])) {
      if (own.from === hint.from && own.to === hint.to && own.textHash === hint.textHash) return false;
      hint = { ...hint, at: own.at };
    }
    await this.hints.write(hint);
    this.hintWritten.set(topicId, Date.now()); this.schedule();
    return true;
  }
  async displayQuote(topicId) {
    const root = this.journal.get("comment", topicId), anchor = root?.values.anchor;
    if (!anchor || anchor.kind !== "range") return "";
    const fallback = quoteMarkdown(anchor.quote, 0, anchor.quote.length) || anchor.quote;
    try {
      const location = this.location(topicId), doc = this.locate(topicId, anchor).doc;
      if (location.status !== "attached" || !doc || location.to <= location.from) return fallback;
      const raw = await this.app.vault.read(doc.file);
      return digest(raw) === location.documentHash ? quoteMarkdown(raw, location.from, location.to) || fallback : fallback;
    } catch { return fallback; }
  }
  documents() {
    if (!this.healthy()) return [];
    return [...this.workspace.documents.values()].filter(doc => this.validDocument(doc)).map(doc => ({ path: doc.source.path, documentHash: doc.source.documentHash, documentKey: doc.documentKey }));
  }
  topicHidden(kind, id) {
    try {
      const entity = kind === "document" ? "comment" : kind;
      return this.journal.hidden?.(entity, id) || null;
    } catch { return null; }
  }
  query(filters = {}) {
    const unknown = filters && typeof filters === "object" ? Object.keys(filters).filter(key => key !== "operation" && !QUERY_FILTERS.includes(key)) : [];
    if (unknown.length) throw this.coded(`comment.query does not take ${unknown.join(", ")}. It takes ${QUERY_FILTERS.join(", ")}.`, "INVALID_ARGUMENT");
    const api = this.plugin.api;
    if (!api || this.disposed) return [];
    let epoch = null, request = null;
    try {
      epoch = JSON.stringify([this.queryEpoch, this.index().commentsRevision, api.journalRevision?.() ?? null, this.workspace?.revision ?? null, this.locationsVersion, api.getActor(), (api.getMembers() || []).map(member => [member?.id, member?.label])]);
      request = JSON.stringify(filters ?? {});
    } catch { epoch = null; }
    if (epoch !== null && this.queryCache?.epoch === epoch && this.queryCache.results.has(request)) return [...this.queryCache.results.get(request)];
    const result = this.listTopics(api, filters);
    if (epoch !== null) {
      if (this.queryCache?.epoch !== epoch) this.queryCache = { epoch, results: new Map() };
      if (this.queryCache.results.size >= QUERY_CACHE_ENTRIES) this.queryCache.results.delete(this.queryCache.results.keys().next().value);
      this.queryCache.results.set(request, result);
    }
    return [...result];
  }
  listTopics(api, filters) {
    const listing = this.index(), asked = typeof filters?.path === "string" ? filters.path : "", path = asked ? this.currentPathOf(asked) : "";
    const comments = path ? this.commentsOnPath(listing, path) : listing.comments;
    const topicIds = { task: new Set(), decision: new Set() };
    for (const record of comments) { const topic = commentTopic(record.values); if (topicIds[topic.kind] && topic.id) topicIds[topic.kind].add(topic.id); }
    const records = kind => [...topicIds[kind]].map(id => { try { return api.isCold?.(kind, id) === true ? null : api.get(kind, id); } catch { return null; } }).filter(Boolean);
    return discussionTopics({ tasks: records("task"), decisions: records("decision"), comments, actor: api.getActor(), members: api.getMembers(),
      location: id => this.location(id), archived: (kind, id) => this.archived(kind, id), hidden: (kind, id) => this.topicHidden(kind, id), admins: adminsOf(api) }, path === asked ? filters : { ...filters, path })
      .map(topic => this.currentTopic(topic));
  }
  currentPathOf(path) {
    if (typeof path !== "string" || !path) return path;
    try { if (this.app.vault.getAbstractFileByPath?.(path)) return path; } catch { return path; }
    return this.movedPath(path) || path;
  }
  currentTopic(topic) {
    const current = topic?.topicKind === "document" ? topic.path : "";
    if (!current) return topic;
    const moved = values => {
      const anchor = values?.anchor;
      return anchor && typeof anchor === "object" && typeof anchor.path === "string" && anchor.path !== current ? { ...values, anchor: { ...anchor, path: current } } : values;
    };
    const placed = item => {
      if (!item?.values || typeof item.values !== "object") return item;
      const values = moved(item.values), history = Array.isArray(item.history) ? item.history.map(entry => (entry?.patch && typeof entry.patch === "object" ? { ...entry, patch: moved(entry.patch) } : entry)) : item.history;
      return values === item.values && (!Array.isArray(item.history) || history.every((entry, index) => entry.patch === item.history[index].patch)) ? item : { ...item, values, history };
    };
    const shown = {};
    for (const [key, value] of Object.entries(topic)) shown[key] = Array.isArray(value) ? value.map(placed) : placed(value);
    return shown;
  }
  commentsOnPath(listing, path) {
    const placed = new Set(), here = new Set(this.pathTopics.get(path) || []);
    for (const [notePath, ids] of this.pathTopics) if (notePath !== path) for (const id of ids) placed.add(id);
    return listing.comments.filter(record => {
      const values = record.values || {};
      if (!values.documentId) return true;
      if (here.has(values.documentId)) return true;
      if (placed.has(values.documentId)) return false;
      const root = listing.records.get(values.documentId);
      return !root || !this.bindings.has(values.documentId) || root.values?.anchor?.path === path || this.bindings.get(values.documentId)?.path === path;
    });
  }
  archived(kind, id) {
    if (kind === "task") return Boolean(this.workspace.archivedIds?.has(id)) && !this.plugin.api?.get("task", id);
    if (kind === "decision") return !this.plugin.api?.get("decision", id) && Boolean(this.topicHidden("decision", id));
    if (kind !== "document") return false;
    const root = this.journal.get("comment", id), anchor = root?.values.anchor;
    if (!root) return Boolean(this.topicHidden("document", id));
    if (!anchor?.path || this.locate(id, anchor).status !== "detached") return false;
    const bound = this.bindings.get(id)?.file, moved = this.movedPath(anchor.path);
    return archivedNote(anchor.path, this.app) || Boolean(moved && archivedNote(moved, this.app)) || Boolean(bound && archivedNote(bound.path, this.app)) || Boolean(this.workspace.movedToArchive?.(anchor.path))
      || ["archived", "deleted"].includes(this.lifecycleStatus(anchor.path)?.state) || Boolean(this.healthy() && this.documentDeleted(id, anchor));
  }
  revision(kind, id) {
    const record = kind === "document" ? this.journal.get("comment", id) : this.plugin.api.get(kind, id);
    if (!record || (conflict(record) && !(kind === "document" && record.values.owner === this.plugin.getActor() && Object.keys(record.conflicts).every(field => ["text", "deleted"].includes(field))))) throw new Error("The comment topic is unavailable or conflicted.");
    const source = kind === "document" ? this.sourceFor(record.values, record.id)?.source : record.source;
    return { expectedTopicHeads: [...record.heads], ...(source ? { expectedSourceHash: source.documentHash } : {}) };
  }
  canWrite(kind, id) {
    if (!this.healthy()) return false;
    const record = kind === "document" ? this.journal.get("comment", id) : this.plugin.api.get(kind, id);
    return kind === "document" ? Boolean(record && (!conflict(record) || record.values.owner === this.plugin.getActor() && Object.keys(record.conflicts).every(field => ["text", "deleted"].includes(field))) && canEdit(this.sourceFor(record.values, id), this.plugin.getActor())) : canEdit(record, this.plugin.getActor());
  }
  async capture({ path, expectedHash, from = 0, to = 0, mode = "text" }) {
    const actor = this.plugin.getActor(), doc = this.workspace.documents.get(path);
    if (!doc || !this.healthy() || doc.source.documentHash !== expectedHash) throw new Error("Save and reindex the document before capturing a comment.");
    await this.verify(doc, actor, expectedHash);
    const raw = await this.app.vault.read(doc.file);
    this.workspace.assertSourceEditor(doc, doc.file, actor);
    if (digest(raw) !== expectedHash) throw new Error("Source changed before capturing the comment.");
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) throw new Error("Selection is outside the saved document.");
    if (from === to) return captureAnchor(path, raw, { from: 0, to: 0, documentKey: doc.documentKey });
    const text = normalized(raw);
    if (to > text.length) throw new Error("Selection is outside the saved document.");
    const { legacyEnd, captureRange } = origins();
    const anchor = captureAnchor(path, raw, { from, to: legacyEnd(text, from, to), documentKey: doc.documentKey });
    this.rememberRange(anchor, captureRange(raw, anchor, { from, to, mode: mode === "structure" ? "structure" : "text" }));
    return anchor;
  }
  rememberRange(anchor, range) {
    const now = Date.now();
    for (const [key, entry] of this.capturedRanges) if (now - entry.at > CAPTURED_RANGE_MS || this.capturedRanges.size >= CAPTURED_RANGES_MAX) this.capturedRanges.delete(key); else break;
    this.capturedRanges.set(anchorHash(anchor), { range, at: now });
  }
  capturedRange(anchor) {
    if (!anchor || anchor.kind !== "range") return null;
    const entry = this.capturedRanges.get(anchorHash(anchor));
    return entry && Date.now() - entry.at <= CAPTURED_RANGE_MS ? entry.range : null;
  }
  async verify(doc, actor, expectedHash) {
    if (!this.healthy() || typeof expectedHash !== "string" || expectedHash !== doc.source.documentHash) throw new Error("Source revision changed. Refresh and review before commenting.");
    this.workspace.assertSourceEditor(doc, doc.file, actor); assertCanEdit(doc, actor);
    const raw = await this.app.vault.read(doc.file);
    this.workspace.assertSourceEditor(doc, doc.file, actor);
    if (!this.healthy() || digest(raw) !== expectedHash) throw new Error("Source revision changed. Refresh and review before commenting.");
    assertCanEdit(this.workspace.documentSnapshot(doc.source.path, raw), actor);
    return raw;
  }
  async mutate(id, patch, options = {}) {
    validateFields("comment", patch); patch = clone(patch); options = reviewedOptions(options);
    const actor = this.plugin.getActor(), previous = this.journal.get("comment", id);
    if (!Array.isArray(options.expectedHeads)) throw new Error("Provide expectedHeads for a comment write.");
    if (!heads(previous?.heads, options.expectedHeads)) throw new Error("Comment changed. Refresh and review before saving.");
    if (previous && previous.values.owner !== actor && !(!Object.hasOwn(patch, "text") && adminAccess(this.plugin.api, actor).admin)) throw new Error("Only the comment owner can edit it.");
    if (previous && ["taskId", "decisionId", "documentId", "parentId"].some(field => Object.hasOwn(patch, field) && patch[field] !== (previous.values[field] || ""))) throw new Error("Comment topic and parent are immutable.");
    const values = { ...previous?.values, ...clone(patch) };
    const doc = this.sourceFor(values, id);
    if (!doc) {
      if (previous && Object.keys(patch).length && Object.keys(patch).every(field => LIFECYCLE_FIELDS.includes(field))) return this.mutateDetached(id, patch, options, previous, actor);
      throw new Error("Document identity is detached or ambiguous. Explicitly reattach it before writing.");
    }
    const raw = await this.verify(doc, actor, options.expectedSourceHash);
    if (patch.anchor) {
      validateAnchor(patch.anchor);
      const expected = captureAnchor(doc.source.path, raw, { from: patch.anchor.from, to: patch.anchor.to, documentKey: doc.documentKey });
      if (!equal(expected, patch.anchor)) throw new Error("The captured document anchor changed. Capture it again.");
    }
    this.placementOf(values, previous, patch, raw, doc, options);
    const check = async () => {
      if (this.plugin.commentsService !== this || this.disposed) throw new Error("Comments provider changed. Review before saving.");
      if (values.parentId) {
        const root = this.journal.get("comment", values.documentId);
        if (!root || !heads(root.heads, options.expectedTopicHeads)) throw new Error("Document thread changed. Review it before replying.");
        if (!previous && root.values.resolved) throw new Error("Reopen the resolved thread before replying.");
        if (!previous && !heads(this.journal.get("comment", values.parentId)?.heads, options.expectedParentHeads)) throw new Error("Reply target changed. Review it before replying.");
      }
      await this.verify(doc, actor, options.expectedSourceHash);
      if (this.sourceFor(values, id)?.file !== doc.file) throw new Error("Document identity changed before commenting.");
      await options.beforeWrite?.();
    };
    const result = await this.plugin.withJournal(() => this.journal.mutate("comment", id, patch, { ...options, beforeWrite: check }));
    this.schedule(); return result;
  }
  async mutateDetached(id, patch, options, previous, actor) {
    const rootOf = values => values.parentId ? this.journal.get("comment", values.documentId) : this.journal.get("comment", id);
    const root = rootOf(previous.values), admin = adminAccess(this.plugin.api, actor).admin;
    if (!root || conflict(root) || !this.healthy()) throw new Error("The comment topic is unavailable or conflicted.");
    if (root.values.owner !== actor && !admin) throw new Error("Only the thread owner or an admin can change a comment whose document is gone.");
    const check = async () => {
      if (this.plugin.commentsService !== this || this.disposed || this.plugin.getActor?.() !== actor) throw new Error("Comments provider changed. Review before saving.");
      const current = rootOf(previous.values);
      if (!current || conflict(current) || (current.values.owner !== actor && !adminAccess(this.plugin.api, actor).admin)) throw new Error("The comment topic is unavailable or conflicted.");
      await options.beforeWrite?.();
    };
    await check();
    this.placementOf(previous.values, previous, patch, null, null, options);
    this.lifecycleWrites.set(id, root.values.owner);
    try {
      const result = await this.plugin.withJournal(() => this.journal.mutate("comment", id, patch, { ...options, beforeWrite: check }));
      this.schedule(); return result;
    } finally { this.lifecycleWrites.delete(id); }
  }
  async add({ topicKind, topicId, text, parentId = "", anchor, ...options }) {
    validateFields("comment", { text, parentId });
    options = reviewedOptions(options);
    const id = newId();
    if (topicKind === "document") {
      if (anchor && topicId) throw new Error("New document threads cannot reuse a topic ID.");
      if (!topicId && parentId) throw new Error("A new document thread cannot have a parent.");
      const root = topicId ? this.journal.get("comment", topicId) : null;
      if (topicId && (!root || conflict(root) || !heads(root.heads, options.expectedTopicHeads))) throw new Error("Document thread changed. Review it before replying.");
      return this.mutate(id, { taskId: "", decisionId: "", documentId: topicId || id, parentId: topicId ? parentId || topicId : "", anchor: topicId ? null : anchor, text, deleted: false, resolved: false }, { ...options, expectedHeads: [] });
    }
    if (!["task", "decision"].includes(topicKind)) throw new Error("Unknown comment topic.");
    const api = this.plugin.api, actor = api.getActor();
    let topic = api.get(topicKind, topicId);
    if (!topic || !heads(topic.heads, options.expectedTopicHeads)) throw new Error("Topic changed. Review before commenting.");
    if (parentId && !heads(this.journal.get("comment", parentId)?.heads, options.expectedParentHeads)) throw new Error("Reply target changed. Review before replying.");
    if (topic.source) {
      if (topic.source.documentHash !== options.expectedSourceHash) throw new Error("Source revision changed. Refresh before commenting.");
      await this.workspace.verifyCandidate(topic, actor);
      topic = await this.workspace.pinTask(topicId, { expectedHeads: options.expectedTopicHeads });
    }
    const beforeWrite = async () => {
      if (this.plugin.api !== api || this.plugin.commentsService !== this || this.disposed || api.getActor() !== actor) throw new Error("Comments provider or actor changed before saving.");
      const current = api.get(topicKind, topicId);
      if (!current || !heads(current.heads, topic.heads)) throw new Error("Topic changed. Review before commenting.");
      assertCanEdit(current, actor);
      if (parentId && !heads(this.journal.get("comment", parentId)?.heads, options.expectedParentHeads)) throw new Error("Reply target changed. Review before replying.");
      if (topic.source) await this.workspace.verifyCandidate(topic, actor);
    };
    await beforeWrite();
    const patch = { taskId: topicKind === "task" ? topicId : "", decisionId: topicKind === "decision" ? topicId : "", parentId, text, deleted: false };
    this.placementOf({}, null, patch, null, null, options);
    return this.plugin.mutate("comment", id, patch, { expectedHeads: [], beforeWrite, ...(options.agent ? { agent: options.agent } : {}) });
  }
  async edit(id, patch, options) {
    if (!patch || Object.keys(patch).some(key => !["text", "deleted"].includes(key))) throw new Error("Comment edits support text and deleted only.");
    const record = this.journal.get("comment", id);
    if (!record || !Array.isArray(options?.expectedHeads)) throw new Error("Query the comment and provide expectedHeads.");
    if (record.values.owner !== this.plugin.api?.getActor?.() && (Object.hasOwn(patch, "text") || !adminAccess(this.plugin.api).admin)) throw new Error("Only the comment owner can edit it.");
    return this.update(id, patch, options);
  }
  async update(id, patch, options) {
    validateFields("comment", patch); patch = clone(patch); options = reviewedOptions(options);
    const record = this.journal.get("comment", id), api = this.plugin.api, actor = api.getActor();
    if (record.values.documentId) return this.plugin.mutate("comment", id, patch, options);
    const topic = commentTopic(record.values), target = api.get(topic.kind, topic.id);
    const beforeWrite = async () => {
      if (this.disposed || this.plugin.commentsService !== this || this.plugin.api !== api || api.getActor() !== actor) throw new Error("Comments provider or actor changed before saving.");
      const current = api.get(topic.kind, topic.id);
      if (!current || !heads(current.heads, options.expectedTopicHeads)) throw new Error("Topic changed. Review before commenting.");
      assertCanEdit(current, actor);
      if (target?.source) {
        if (target.source.documentHash !== options.expectedSourceHash) throw new Error("Source revision changed. Refresh before commenting.");
        await this.workspace.verifyCandidate(target, actor);
      }
      await options.beforeWrite?.();
    };
    await beforeWrite();
    this.placementOf(record.values, record, patch, null, null, options);
    return this.plugin.mutate("comment", id, patch, { ...options, beforeWrite });
  }
  async resolve(id, resolved, options) {
    const record = this.journal.get("comment", id);
    if (!record || record.values.parentId || typeof resolved !== "boolean" || !Array.isArray(options?.expectedHeads)) throw new Error("Resolve a root comment with explicit expectedHeads.");
    const actor = this.plugin.api?.getActor?.();
    if (record.values.owner !== actor && !adminAccess(this.plugin.api, actor).admin) throw new Error("Only the comment owner can resolve it.");
    return this.update(id, { resolved }, options);
  }
  async remove(id, options = {}) {
    const record = this.journal.get("comment", id);
    if (!record) throw new Error("This item no longer exists. Refresh to see the current list.");
    if (!Array.isArray(options.expectedHeads)) throw new Error("Query the comment and provide expectedHeads.");
    if (record.values.owner !== this.plugin.getActor() && !adminAccess(this.plugin.api).admin) throw new Error("Only the comment owner can delete it.");
    if (typeof this.plugin.purge !== "function") throw new Error("Update Orbit Identity to delete comments.");
    const keys = await this.plugin.purge("comment", id, { expectedHeads: [...options.expectedHeads] });
    let moved = false;
    for (const key of Array.isArray(keys) ? keys : []) {
      if (!String(key).startsWith("comment/")) continue;
      const removed = String(key).slice("comment/".length), located = this.locations.delete(removed);
      this.bindings.delete(removed); this.clearConfirmation(removed); moved ||= located;
    }
    if (moved && !this.disposed) this.app.workspace.trigger("orbit-comments:changed");
    this.schedule();
    return keys;
  }
  pendingUndo(ids, now = Date.now()) {
    if (this.disposed) return null;
    const actor = this.plugin.getActor();
    let best = null;
    for (const id of ids || []) {
      const record = this.journal.get("comment", id);
      let hidden = null;
      if (!record) { try { hidden = this.journal.hidden?.("comment", id) || null; } catch { hidden = null; } }
      const found = recentDeletion(record, hidden, actor, now);
      if (found && (!best || found.until > best.until)) best = { id, ...found };
    }
    return best;
  }
  async undo(id) {
    const record = this.journal.get("comment", id), actor = this.plugin.getActor(), admin = adminAccess(this.plugin.api, actor).admin;
    if (!record) {
      const hidden = this.journal.hidden?.("comment", id);
      if (!hidden) throw new Error("This item no longer exists. Refresh to see the current list.");
      if (hidden.actor !== actor && !admin) throw new Error("Only the member who deleted these items can restore them.");
      if (typeof this.plugin.restore !== "function") throw new Error("Update Orbit Identity to delete comments.");
      const keys = await this.plugin.restore(hidden.receipt);
      this.schedule(); return keys;
    }
    if (record.values.owner !== actor && !admin) throw new Error("Only the comment owner can edit it.");
    if (!record.values.deleted) return record;
    const topic = commentTopic(record.values);
    return this.edit(id, { deleted: false }, { ...this.revision(topic.kind, topic.id), expectedHeads: record.heads });
  }
  async reattach(id, anchor, options) {
    const root = this.journal.get("comment", id);
    if (!root || root.values.documentId !== id || root.values.parentId) throw new Error("Select a document thread root.");
    return this.mutate(id, { anchor }, options);
  }
  async changeRange(id, anchor, options = {}) {
    const root = this.journal.get("comment", id), actor = this.plugin.getActor?.();
    if (!root || root.values.documentId !== id || root.values.parentId) throw new Error("Select a document thread root.");
    validateAnchor(anchor);
    if (anchor.kind !== "range") throw new Error("Select the new passage first.");
    if (root.values.anchor?.kind !== "range") throw new Error("A comment on the whole document has no range to change.");
    if (conflict(root)) throw new Error("The comment topic is unavailable or conflicted.");
    const doc = this.locate(id, root.values.anchor).doc;
    if (!doc || !this.healthy() || !this.validDocument(doc) || doc.source.path !== anchor.path) throw new Error("Select the new passage in the thread's document.");
    if (!canEdit(doc, actor)) throw new Error("Only members who may edit the document can change a comment's range.");
    clearTimeout(this.hintQueue.get(id)?.timer); this.hintQueue.delete(id); this.clearConfirmation(id); this.chosen.set(id, Date.now());
    if (root.values.owner === actor || adminAccess(this.plugin.api, actor).admin) {
      const result = await this.reattach(id, anchor, { expectedSourceHash: anchor.documentHash, expectedHeads: [...root.heads], ...reviewedOptions(options) });
      this.chosen.set(id, Date.now());
      return { id, mode: "anchor", record: result };
    }
    const raw = await this.app.vault.read(doc.file);
    if (this.disposed || digest(raw) !== anchor.documentHash || !validLogin(actor)) throw new Error("Source revision changed. Refresh and review before commenting.");
    const hint = makeHint({ topicId: id, writer: actor, device: this.deviceId(), source: "selected", anchor: root.values.anchor, at: this.stampAfter(id),
      path: doc.source.path, documentKey: doc.documentKey || "", raw, from: anchor.from, to: anchor.to });
    if (!hint) throw new Error("This passage is too long to keep as a comment range.");
    await this.hints.write(hint);
    this.hintWritten.set(id, Date.now()); this.chosen.set(id, Date.now()); this.schedule();
    return { id, mode: "hint" };
  }
  canChangeRange(id) {
    const root = this.journal.get("comment", id);
    return Boolean(root && !conflict(root) && root.values.documentId === id && !root.values.parentId && root.values.anchor?.kind === "range" && this.canHint(id));
  }
  reactions(id) { return reactionSummary(this.index().reactionsOf.get(id) || [], id, this.plugin.getActor()); }
  async react(id, value, options = {}) {
    validateFields("reaction", { commentId: id, value }); options = reviewedOptions(options);
    const api = this.plugin.api, actor = this.plugin.getActor(), reactionId = `${id}--${actor}`;
    const record = this.journal.get("comment", id);
    if (!record || !Array.isArray(options.expectedHeads) || !Array.isArray(options.expectedCommentHeads)) throw new Error("Review comment and own reaction revisions before reacting.");
    const expectedCommentHeads = [...options.expectedCommentHeads], topic = commentTopic(record.values);
    const check = async () => {
      if (!this.healthy() || this.plugin.api !== api || this.plugin.commentsService !== this || this.plugin.getActor() !== actor) throw new Error("Comments provider or actor changed before saving.");
      const current = this.journal.get("comment", id);
      if (!current || conflict(current) || current.values.deleted || !heads(current.heads, expectedCommentHeads)) throw new Error("Comment changed. Review before reacting.");
      const target = topic.kind === "document" ? this.journal.get("comment", topic.id) : api.get(topic.kind, topic.id);
      if (!target || conflict(target) || !heads(target.heads, options.expectedTopicHeads)) throw new Error("Topic changed. Review before reacting.");
      if (topic.kind === "document") {
        const doc = this.sourceFor(current.values, id);
        if (!doc) throw new Error("Document identity is unavailable.");
        await this.verify(doc, actor, options.expectedSourceHash);
      } else {
        assertCanEdit(target, actor);
        if (target.source) {
          if (target.source.documentHash !== options.expectedSourceHash) throw new Error("Source revision changed. Refresh before reacting.");
          await this.workspace.verifyCandidate(target, actor);
        }
      }
    };
    await check();
    return this.plugin.withJournal(() => this.journal.mutate("reaction", reactionId, { commentId: id, value }, {
      expectedHeads: options.expectedHeads, resolve: options.resolve === true, beforeWrite: check,
    }));
  }
  async open(id, { source = false, anchor = null } = {}) {
    const record = this.journal.get("comment", id);
    if (!record) throw new Error("Comment is unavailable.");
    const topic = commentTopic(record.values);
    if (topic.kind !== "document") {
      if (source && topic.kind === "task") return this.workspace.openSource(topic.id);
      const consumer = this.app.plugins.plugins[topic.kind === "task" ? "orbit-board" : "orbit-decisions"]?.api;
      if (consumer?.version !== 1) throw new Error("Enable the topic plugin before opening this discussion.");
      const details = topic.kind === "task" ? consumer.openTask : consumer.openDecision;
      if (typeof details === "function") return details.call(consumer, topic.id, { commentId: id });
      if (typeof consumer.openDiscussion !== "function") throw new Error("Update the topic plugin to open adjacent discussions.");
      return consumer.openDiscussion(topic.id, { anchor });
    }
    if (!source) {
      const api = this.app.plugins.plugins["orbit-comments"]?.api;
      if (api?.version !== 1) throw new Error("Enable Orbit Comments to open document comments.");
      if (typeof api.reveal === "function") return api.reveal({ topicId: topic.id, commentId: id });
      return api.open({ topicId: topic.id, anchor });
    }
    await this.refresh(); const location = this.location(topic.id), root = this.journal.get("comment", topic.id);
    const doc = this.sourceFor(root?.values || {}, topic.id);
    if (!doc || !["attached", "detached", "ambiguous"].includes(location.status)) throw new Error("Source identity is unavailable. No other file was opened.");
    if (digest(await this.app.vault.read(doc.file)) !== location.documentHash || !this.validDocument(doc)) throw new Error("Source changed. Refresh before opening.");
    const leaf = this.app.workspace.getLeavesOfType?.("markdown").find(leaf => leaf.view.file === doc.file) || this.app.workspace.getLeaf("tab");
    return leaf.openFile(doc.file, { eState: { line: location.status === "attached" ? location.line : location.lastLine || 0 } });
  }
  coded(message, code) { return Object.assign(new Error(message), { code }); }
  refuseChosenAuthors(input) {
    const chosen = ["authors", "author", "actor", "owner"].filter(key => Object.hasOwn(input || {}, key));
    if (chosen.length) throw this.coded(`The operator is the member of this device; remove ${chosen.join(", ")} from the request.`, "INVALID_ARGUMENT");
  }
  attribution(record) {
    const values = record?.values;
    return Array.isArray(values?.authors) && values.authors.length && values.agent ? { authors: values.authors, agent: values.agent } : null;
  }
  threadsRevision() { return `${this.index().commentsRevision}:${this.locationsVersion}`; }
  threadPath(id) {
    const location = this.location(id), root = this.journal.get("comment", id), anchored = root?.values.anchor?.path || "";
    return location.path || this.bindings.get(id)?.path || (anchored && this.movedPath(anchored)) || anchored;
  }
  async threadModels(roots, listing) {
    const replies = new Map(roots.map(root => [root.id, []]));
    for (const record of listing.comments) if (record.values.parentId && replies.has(record.values.documentId)) replies.get(record.values.documentId).push(record);
    const texts = new Map();
    const textOf = async path => {
      if (texts.has(path)) return texts.get(path);
      const doc = path ? this.workspace.documents.get(path) : null;
      let entry = { text: null, key: "" };
      if (doc && this.validDocument(doc)) { try { const raw = await this.read(doc.file); entry = { text: normalized(raw), key: digest(raw) }; } catch { entry = { text: null, key: "" }; } }
      texts.set(path, entry); return entry;
    };
    const models = [];
    let states = null;
    try { states = documentStates().documentStates(this.app); } catch { states = null; }
    for (const root of roots) {
      const path = this.threadPath(root.id), location = this.location(root.id), source = await textOf(location.status === "attached" || location.fallback ? path : "");
      const usable = source.text !== null && source.key === location.documentHash ? source : { text: null, key: "" };
      const document = this.documentOfThread(root, path, location, states), shown = location.status !== "attached" && document.path && document.path !== path ? document.path : path;
      models.push(readModel().threadModel(root, replies.get(root.id), { path: shown, location, text: usable.text, textKey: usable.key, mode: this.extensionOf(root)?.range?.mode || "text",
        reactionsOf: id => this.reactions(id), document, held: this.heldIn("document", root.id) }));
    }
    return models;
  }
  heldComments() {
    let records = [];
    try { records = ((typeof this.journal?.held === "function" ? this.journal.held() : this.plugin.api?.held?.())?.records || []).filter(entry => entry.kind === "comment"); } catch { records = []; }
    const signature = records.map(entry => `${entry.key}:${entry.hold}:${(entry.paths || []).join(",")}`).join("|");
    if (this.heldCache?.signature === signature) return this.heldCache.list;
    const known = this.heldCache?.facts || new Map(), facts = new Map();
    for (const entry of records) {
      const before = known.get(entry.id), same = before && before.paths.join(",") === (entry.paths || []).join(",");
      facts.set(entry.id, { ...(same ? before : {}), id: entry.id, hold: entry.hold, reason: entry.reason, paths: [...(entry.paths || [])] });
    }
    const list = [...facts.values()];
    this.heldCache = { signature, facts, list };
    const unread = list.filter(fact => !fact.read);
    if (unread.length) void this.readHeld(unread);
    return list;
  }
  async readHeld(list) {
    let changed = false;
    for (const fact of list) {
      fact.read = true;
      for (const path of fact.paths) {
        try {
          const value = JSON.parse(await this.app.vault.adapter.read(path));
          if (value?.entity !== "comment" || value.entityId !== fact.id) continue;
          if (typeof value.at === "string" && (!fact.at || value.at < fact.at)) fact.at = value.at;
          if (typeof value.actor === "string" && !fact.actor) fact.actor = value.actor;
          const patch = value.patch && typeof value.patch === "object" ? value.patch : {};
          for (const field of ["documentId", "taskId", "decisionId", "parentId"]) if (typeof patch[field] === "string" && patch[field] && !fact[field]) fact[field] = patch[field];
          changed = true;
        } catch {}
      }
    }
    if (changed && !this.disposed) { this.schedule(); this.app.workspace.trigger("orbit-comments:changed"); }
  }
  heldIn(topicKind, topicId) {
    const field = topicKind === "document" ? "documentId" : topicKind === "decision" ? "decisionId" : "taskId";
    return this.heldComments().filter(fact => fact[field] === topicId && fact.id !== topicId)
      .map(fact => ({ id: fact.id, parentId: fact.parentId || "", at: fact.at || "", actor: fact.actor || "", hold: fact.hold, reason: fact.reason }));
  }
  documentOfThread(root, path, location, states) {
    const gone = this.archived("document", root.id);
    let info = { state: "unknown", path };
    try { info = states?.stateOf(path || root.values.anchor?.path || "") || info; } catch { info = { state: "unknown", path }; }
    let state = info.state;
    if (gone && ["live", "restored", "unknown"].includes(state)) state = "archived";
    else if (!gone && state === "unknown" && ["attached", "pending"].includes(location?.status)) state = "live";
    let kept = false;
    try { kept = this.plugin.api?.references?.recordState?.("comment", root.id)?.state === "kept"; } catch { kept = false; }
    return { state, path: info.path || path, at: info.at || null, by: info.by || null, kept };
  }
  async threads(filters = {}) {
    const { threadFilter, threadMatches, byActivity, afterCursor, cursorOf } = readModel(), spec = threadFilter(filters), asked = spec.path;
    if (asked) spec.path = this.currentPathOf(asked);
    if (asked && asked !== spec.path && spec.state !== "open") await this.thawThreads(asked);
    if (!this.healthy()) throw this.coded("Comments are not ready. Try again once the vault has loaded.", "NOT_READY");
    if (spec.path && spec.state !== "open") await this.thawThreads(spec.path);
    await this.refresh();
    const listing = this.index();
    const roots = listing.roots.filter(root => !spec.path || this.threadPath(root.id) === spec.path || this.movedPath(root.values.anchor?.path || "") === spec.path);
    const models = (await this.threadModels(roots, listing)).filter(thread => threadMatches(thread, spec)).sort(byActivity);
    const page = models.filter(thread => afterCursor(thread, spec.cursor)).slice(0, spec.limit);
    const last = page[page.length - 1];
    return { threads: page, next: last && models.indexOf(last) < models.length - 1 ? cursorOf(last) : null, total: models.length, revision: this.threadsRevision() };
  }
  async thawThreads(path) {
    const spec = { kind: "thread", path };
    try {
      if (!(this.journal.coldTopics?.(spec)?.count > 0)) return 0;
      return typeof this.plugin.thaw === "function" ? await this.plugin.thaw(spec) : await this.journal.thaw(spec);
    } catch (error) { this.log().error("comments.thaw-failed", error, { path }); return 0; }
  }
  async pathThreads(path, { thaw = false } = {}) {
    if (typeof path !== "string" || !path || !this.healthy()) return [];
    if (thaw) await this.thawThreads(path);
    await this.refresh();
    const listing = this.index(), roots = listing.roots.filter(root => this.threadPath(root.id) === path && !this.archived("document", root.id));
    return this.threadModels(roots, listing);
  }
  async thread(id) {
    const root = this.journal.get("comment", id);
    if (!root || root.values.documentId !== id || root.values.parentId) throw this.coded("No document thread has this ID.", "NOT_FOUND");
    await this.refresh();
    return (await this.threadModels([this.journal.get("comment", id) || root], this.index()))[0];
  }
  async sourceOf(path) {
    if (typeof path !== "string" || !path) throw this.coded("Give the document's path.", "INVALID_ARGUMENT");
    if (archivedNote(path, this.app)) throw this.coded("This document is archived; agents do not comment there.", "HIDDEN_PATH");
    const readDoc = async () => { const doc = this.workspace.documents.get(path); return doc && this.validDocument(doc) ? { doc, raw: await this.app.vault.read(doc.file) } : null; };
    let found = await readDoc();
    if (!found || digest(found.raw) !== found.doc.source.documentHash) { await this.workspace.scan(); found = await readDoc(); }
    if (!found) throw this.coded("This document does not exist or is outside the shared workspace.", "NOT_FOUND");
    const hash = digest(found.raw);
    if (hash !== found.doc.source.documentHash) throw this.coded("The document changed while it was read. Try again.", "CONFLICT");
    return { doc: found.doc, raw: found.raw, hash };
  }
  async select({ path, selector } = {}) {
    const { doc, raw, hash } = await this.sourceOf(path), text = normalized(raw);
    const target = selectors().resolveSelector(raw, selector), { excerpt } = origins();
    const whole = target.mode === "document";
    return { path: doc.source.path, documentHash: hash, mode: target.mode, from: whole ? 0 : target.from, to: whole ? 0 : target.to,
      startLine: whole ? null : lineAt(text, target.from) + 1, endLine: whole ? null : lineAt(text, target.to) + 1, quote: whole ? "" : excerpt(text, target.from, target.to), length: whole ? 0 : target.to - target.from };
  }
  async post(input = {}) {
    this.refuseChosenAuthors(input);
    const { path, selector, text, agent } = input, known = agentIdentity().validateAgent(agent);
    if (typeof text !== "string" || !text.trim()) throw this.coded("Write the comment's text.", "INVALID_ARGUMENT");
    const { doc, raw, hash } = await this.sourceOf(path);
    const target = selectors().resolveSelector(raw, selector), whole = target.mode === "document";
    const anchor = await this.capture({ path: doc.source.path, expectedHash: hash, from: whole ? 0 : target.from, to: whole ? 0 : target.to, mode: target.mode === "structure" ? "structure" : "text" });
    const comment = await this.add({ topicKind: "document", text, anchor, expectedSourceHash: hash, agent: known });
    return this.thread(comment.id);
  }
  async reply(input = {}) {
    this.refuseChosenAuthors(input);
    const { threadId, parentId = "", text, agent, expectedHeads } = input, known = agentIdentity().validateAgent(agent);
    if (typeof text !== "string" || !text.trim()) throw this.coded("Write the reply's text.", "INVALID_ARGUMENT");
    if (!Array.isArray(expectedHeads)) throw this.coded("Read the thread, then give expectedHeads of the comment you answer.", "INVALID_ARGUMENT");
    const root = this.journal.get("comment", threadId);
    if (!root || root.values.documentId !== threadId || root.values.parentId) throw this.coded("No document thread has this ID.", "NOT_FOUND");
    const parent = parentId ? this.journal.get("comment", parentId) : root;
    if (!parent || parent.values.documentId !== threadId) throw this.coded("The comment you answer is not in this thread.", "NOT_FOUND");
    const located = this.sourceFor(root.values, threadId);
    if (!located) throw this.coded("The thread's document is gone or ambiguous; a reply needs the document.", "CONFLICT");
    const { hash } = await this.sourceOf(located.source.path);
    await this.add({ topicKind: "document", topicId: threadId, parentId: parent.id, text, expectedTopicHeads: parent === root ? [...expectedHeads] : [...root.heads], expectedParentHeads: [...expectedHeads], expectedSourceHash: hash, agent: known });
    return this.thread(threadId);
  }
  async setState(input = {}) {
    this.refuseChosenAuthors(input);
    const { id, agent, expectedHeads } = input, known = agentIdentity().validateAgent(agent);
    const fields = ["resolved", "deleted"].filter(key => input[key] !== undefined);
    if (fields.length !== 1 || typeof input[fields[0]] !== "boolean") throw this.coded("Give exactly one of resolved or deleted, as true or false.", "INVALID_ARGUMENT");
    if (!Array.isArray(expectedHeads)) throw this.coded("Read the thread, then give expectedHeads of the comment you change.", "INVALID_ARGUMENT");
    const record = this.journal.get("comment", id);
    if (!record || !record.values.documentId) throw this.coded("No document comment has this ID.", "NOT_FOUND");
    const rootId = record.values.documentId, root = this.journal.get("comment", rootId);
    if (!root) throw this.coded("No document thread has this ID.", "NOT_FOUND");
    const located = this.sourceFor(root.values, rootId), source = located ? await this.sourceOf(located.source.path) : null;
    const revision = { expectedHeads: [...expectedHeads], expectedTopicHeads: [...root.heads], ...(source ? { expectedSourceHash: source.hash } : {}), agent: known };
    if (fields[0] === "resolved") await this.resolve(id, input.resolved, revision);
    else await this.edit(id, { deleted: input.deleted }, revision);
    return this.thread(rootId);
  }
  dispose() {
    if (this.disposed) return;
    if (this.locationCacheHandle) { try { void Promise.resolve(this.locationCacheHandle.dispose()).catch(() => {}); } catch {} }
    this.disposed = true; clearTimeout(this.timer);
    try { this.follower?.dispose(); } catch {}
    this.follower = null;
    for (const ref of this.refs || []) this.app.workspace.offref?.(ref);
    for (const ref of this.fileRefs || []) this.app.vault.offref?.(ref);
    for (const { timer } of this.hintQueue.values()) clearTimeout(timer);
    for (const { timer } of this.confirmations.values()) if (timer) clearTimeout(timer);
    this.hintQueue.clear(); this.confirmations.clear(); this.hints.dispose(); this.capturedRanges.clear();
    this.bindings.clear(); this.locations.clear(); this.removedHints.clear(); this.hintKeys.clear(); this.shownTexts.clear();
    const logger = this.logger;
    this.logger = null;
    try { logger?.dispose?.(); } catch {}
  }
}

module.exports = { CommentsService, discussionTopics };
