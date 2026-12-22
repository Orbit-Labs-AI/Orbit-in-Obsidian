"use strict";

const { validateFields } = require("../orbit-core/collab/core-constants");
const { newId } = require("../orbit-core/runtime/ids");
const { validLogin } = require("../orbit-core/runtime/login");
const { digest } = require("../orbit-core/markdown/markdown");
const { canEdit, assertCanEdit } = require("./permissions");
const { captureAnchor, resolveAnchor, chosenHint, hintsCacheKey, validateAnchor, commentTopic, normalized, lineAt, anchorHash, canonical, archivedNote } = require("./comment-anchor");
const { AnchorHints, makeHint } = require("./anchor-hints");
const { quoteMarkdown } = require("./excerpt");
const { place } = require("./store-layout");
const { deviceIdOf } = require("./account-state");
const { createLogger } = require("./diagnostics");
const { discussionTopics, recentDeletion, adminAccess, adminsOf, UNDO_MS, reactionSummary } = require("../orbit-core/comments/comment-topics");

const agentIdentity = () => require("./agent-identity");
const documentStates = () => require("../orbit-core/collab/document-state");
const decisionLinks = () => require("../orbit-core/collab/notification-links");
const origins = () => require("./comment-origin");
const anchorFollow = () => require("../orbit-core/collab/anchor-follow");
const selectors = () => require("./comment-selector");
const readModel = () => require("./comment-read-model");

const DAY = 864e5;
const HOUR = 3600000;
const CONFIRM_MS = 5000;
const OFFSET_MAX = 1048576;
const QUERY_FILTERS = Object.freeze(["path", "member", "text"]);
const LIFECYCLE_FIELDS = Object.freeze(["resolved", "deleted"]);
const CACHED_STATUSES = new Set(["attached", "detached", "ambiguous"]);
const DEVICE_RECORD = /^([a-z0-9-]{1,39})--([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/;
const LOC_FIELDS = ["status", "path", "documentHash", "from", "to", "line", "lastLine", "exact", "strong", "deleted", "quote", "at", "by", "via", "mode"];
const TOPIC_LINK_FIELDS = ["documentId", "taskId", "decisionId", "parentId"];
const SERVICE_MAPS = [
  "bindings", "locations", "removedHints", "hintQueue", "hintWritten",
  "confirmations", "lastLines", "chosen", "lifecycleWrites", "pathTopics", "shownTexts", "capturedRanges", "fileTextCache", "misplaced",
];

const clone = v => JSON.parse(JSON.stringify(v));
const safe = (fn, fb = null) => { try { return fn(); } catch { return fb; } };
const conflict = r => Object.keys(r?.conflicts || {}).length > 0;
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const heads = (a, b) => Array.isArray(b) && equal([...(a || [])].sort(), [...b].sort());
const err = (msg, code) => (code ? Object.assign(new Error(msg), { code }) : new Error(msg));
const reviewed = opts => {
  const out = { ...opts };
  for (const k of ["expectedHeads", "expectedTopicHeads", "expectedParentHeads"]) {
    if (Array.isArray(opts[k])) out[k] = [...opts[k]];
  }
  return out;
};
const sameArr = (a, b) => a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]));
const sameRecs = (a, b) => a.length === b.length && a.every((r, i) => r === b[i] || (r.id === b[i].id && sameArr(r.heads, b[i].heads)));
const lastChangeOf = (root, field) => Date.parse([...(root?.history || [])].reverse().find(e => Object.hasOwn(e?.patch || {}, field))?.at || "");
const cachedLocation = e => Boolean(
  e && typeof e === "object" && CACHED_STATUSES.has(e.status)
  && [e.path, e.documentHash, e.anchor, e.key].every(v => typeof v === "string")
  && (e.status !== "attached" || ([e.from, e.to, e.line].every(Number.isInteger) && e.from >= 0 && e.to >= e.from && e.to <= OFFSET_MAX && e.line >= 0)),
);

const locationViews = new WeakMap();
function published(entry) {
  let view = locationViews.get(entry);
  if (!view) {
    const { anchor: _a, key: _k, mark: _m, ...rest } = entry;
    locationViews.set(entry, (view = Object.freeze(rest)));
  }
  return view;
}

function anchorIdentity(a) {
  return a && typeof a === "object" ? safe(() => anchorHash(a), digest(JSON.stringify(a))) : "";
}

function samePublishedLocation(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  for (const k of LOC_FIELDS) if (a[k] !== b[k]) return false;
  const af = a.fallback, bf = b.fallback;
  return (af?.level || "") === (bf?.level || "") && af?.line === bf?.line && af?.from === bf?.from && af?.to === bf?.to
    && anchorFollow().followKey(a.follow) === anchorFollow().followKey(b.follow);
}

class CommentsService {
  constructor(plugin) {
    Object.assign(this, {
      version: 1, plugin, app: plugin.app, disposed: false, cleanKey: "", cleanRecheckAt: Infinity,
      locationsVersion: 0, queryEpoch: 0, locationCacheRead: null, locationCacheHandle: null, queryCache: null, _memberSig: null,
    });
    for (const k of SERVICE_MAPS) this[k] = new Map();
    this.hints = new AnchorHints(this.app, {
      onChange: () => this.schedule(),
      onRemoved: h => this.hintRemovedElsewhere(h),
      onError: e => this.log().error("comments.hints-load-failed", e),
    });
  }

  get workspace() { return this.plugin.workspaceService; }
  get journal() { return this.plugin.journal; }
  get commentsRevision() { return this.index().commentsRevision; }
  actor() { return this.plugin.getActor?.(); }
  comment(id) { return this.journal.get("comment", id); }
  read(file) { const v = this.app.vault; return typeof v.cachedRead === "function" ? v.cachedRead(file) : v.read(file); }
  log() { return (this.logger ||= createLogger(this.app, { plugin: "orbit-comments" })); }
  isAdmin(actor = this.actor()) { return adminAccess(this.plugin.api, actor).admin; }
  assertLive(api, actor, msg = "Comments provider or actor changed before saving.") {
    if (this.disposed || this.plugin.commentsService !== this || (api && this.plugin.api !== api) || (api ? api.getActor() : this.actor()) !== actor) throw new Error(msg);
  }
  docRoot(id, msg = "Select a document thread root.", code = "") {
    const r = this.comment(id);
    if (!r || r.values.documentId !== id || r.values.parentId) throw err(msg, code);
    return r;
  }
  buildHint(id, root, doc, raw, from, to, source, actor, device) {
    return makeHint({
      topicId: id, writer: actor, device, source, anchor: root.values.anchor,
      at: this.stampAfter(id), path: doc.source.path, documentKey: doc.documentKey || "", raw, from, to,
    });
  }
  closeLocationCache() {
    if (this.locationCacheHandle) safe(() => void Promise.resolve(this.locationCacheHandle.dispose()).catch(() => {}));
  }

  index() {
    const rev = safe(() => (typeof this.journal.revision === "function" ? this.journal.revision() : null));
    if (rev !== null && this.listing?.revision === rev) return this.listing;
    const comments = this.journal.list("comment");
    const reactions = this.journal.list("reaction");
    const records = new Map(), reactionsOf = new Map(), roots = [];
    for (const r of comments) {
      records.set(r.id, r);
      if (r.values.documentId === r.id && !r.values.parentId && !conflict(r)) roots.push(r);
    }
    for (const r of reactions) {
      const id = r.values?.commentId;
      (reactionsOf.get(id) || reactionsOf.set(id, []).get(id)).push(r);
    }
    const prev = this.listing;
    const same = Boolean(prev) && sameRecs(prev.comments, comments) && sameRecs(prev.reactions, reactions);
    const listing = { revision: rev, comments, reactions, records, reactionsOf, roots, commentsRevision: same ? prev.commentsRevision : (prev?.commentsRevision || 0) + 1 };
    let sig = null;
    Object.defineProperty(listing, "signature", {
      enumerable: true,
      get: () => (sig ??= [...comments, ...reactions].map(r => `${r.id}:${(r.heads || []).join(",")}`).join("|")),
    });
    return (this.listing = listing);
  }

  start() {
    if (this.started || this.disposed) return;
    this.started = true;
    const events = ["orbit-documents:changed", "orbit-workspace:changed", "orbit-collab:changed", "orbit-identity:changed", "orbit-moves:changed", "orbit-identity:lifecycle", "orbit-history-source:changed"];
    this.refs = events.map(ev => this.app.workspace.on(ev, () => this.schedule()));
    const v = this.app.vault;
    if (typeof v?.on === "function") {
      this.fileRefs = [
        v.on("create", f => this.hints.changed(f?.path)),
        v.on("modify", f => { this.fileTextCache.delete(f?.path); this.hints.changed(f?.path); }),
        v.on("delete", f => { this.fileTextCache.delete(f?.path); this.hints.changed(f?.path, true); }),
        v.on("rename", (f, old) => { this.fileTextCache.delete(old); this.fileTextCache.delete(f?.path); this.hints.changed(old, true); this.hints.changed(f?.path); }),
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
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.refresh().catch(e => this.log().error("comments.refresh-failed", e)); }, 150);
  }

  locationCache() {
    const account = this.actor();
    if (!validLogin(account)) return null;
    if (this.locationCacheHandle && this.locationCacheAccount === account) return this.locationCacheHandle;
    this.closeLocationCache();
    this.locationCacheAccount = account;
    this.locationCacheHandle = safe(() => require("../orbit-core/storage/view-snapshot").fileSnapshot(
      this.app, { plugin: "orbit-comments", name: "comment-locations", version: 1, account, device: this.deviceId() },
    ));
    return this.locationCacheHandle;
  }

  async readLocationCache() {
    const cache = this.locationCache();
    if (!cache) return;
    const stored = await cache.read().catch(() => null);
    for (const item of Array.isArray(stored?.model?.entries) ? stored.model.entries : []) {
      if (this.disposed) return;
      if (Array.isArray(item) && typeof item[0] === "string" && !this.locations.has(item[0]) && cachedLocation(item[1])) {
        this.locations.set(item[0], Object.freeze({ ...item[1] }));
      }
    }
  }

  writeLocationCache() {
    const c = this.locationCache();
    if (c && !this.disposed) c.write({ entries: [...this.locations].filter(([, e]) => e.mark !== null) });
  }

  visiblePaths() {
    const paths = new Set();
    safe(() => {
      const { leafVisible } = require("../orbit-core/runtime/visibility");
      for (const l of this.app.workspace.getLeavesOfType?.("markdown") || []) {
        const p = l?.view?.file?.path;
        if (typeof p === "string" && leafVisible(l.view)) paths.add(p);
      }
    });
    return paths;
  }

  placementBasis(root, doc, memberSet = null) {
    const hints = this.hintsFor(root, doc, memberSet), base = hintsCacheKey(hints), ext = this.extensionOf(root);
    return { hints, base, ext, key: ext ? `${base}:${ext.key}` : base };
  }

  hintRemovedElsewhere(h) {
    if (this.disposed || !h || h.writer !== this.actor() || h.device !== safe(() => this.deviceId(), "")) return;
    const now = Date.now(), prev = this.removedHints.get(h.topicId);
    this.removedHints.set(h.topicId, { at: now, count: prev && now - prev.at < HOUR ? prev.count + 1 : 1 });
  }

  removedHintWait(id, now = Date.now()) {
    const r = this.removedHints.get(id);
    if (!r) return 0;
    if (now - r.at >= HOUR) { this.removedHints.delete(id); return 0; }
    return Math.max(0, r.at + Math.min(HOUR, 60000 * 2 ** (r.count - 1)) - now);
  }

  movedPath(path) {
    return safe(() => {
      const m = this.plugin.moves || this.plugin.api?.moves;
      const found = typeof m?.resolve === "function" ? m.resolve(path) : null;
      if (typeof found === "string" && found) return found;
      const st = this.lifecycleStatus(path);
      return st?.state === "moved" && typeof st.path === "string" && st.path !== path ? st.path : null;
    });
  }

  lifecycleStatus(path) {
    return safe(() => {
      const lc = this.plugin.lifecycle || this.plugin.api?.documentLifecycle;
      const st = typeof path === "string" && path && typeof lc?.status === "function" ? lc.status(path) : null;
      return st && typeof st.state === "string" ? st : null;
    });
  }

  documentDeleted(id, anchor = this.comment(id)?.values.anchor) {
    if (!anchor?.path) return null;
    for (const p of new Set([this.bindings.get(id)?.path, anchor.path].filter(Boolean))) {
      const st = this.lifecycleStatus(p);
      if (st?.state === "deleted") return { path: st.path || p, at: st.at ?? null, by: st.by || null, commit: st.commit || null };
    }
    return null;
  }

  docMeta(d) { return { path: d.source.path, documentHash: d.source.documentHash, documentKey: d.documentKey }; }
  document(path) { const d = typeof path === "string" && this.healthy() ? this.workspace.documents.get(path) : null; return d && this.validDocument(d) ? this.docMeta(d) : null; }
  documents() { return this.healthy() ? [...this.workspace.documents.values()].filter(d => this.validDocument(d)).map(d => this.docMeta(d)) : []; }
  topicsOn(path) { return [...(this.pathTopics.get(path) || [])]; }
  healthy() { return !this.disposed && !this.plugin.disposed && !this.workspace.scopeError && !this.workspace.diagnostics.length && !this.journal.errors().length && this.plugin.settingsTrusted !== false; }
  sourcesReady() { return this.plugin.extension?.ready !== false && (typeof this.workspace?.revision !== "number" || this.workspace.revision > 0); }
  sourceText(path) { return this.shownTexts.get(path) || null; }

  keepShownTexts(pass, shown) {
    const kept = new Map();
    for (const t of pass.texts.values()) if (shown.has(t.path)) kept.set(t.path, Object.freeze({ hash: t.hash, text: t.norm }));
    for (const [p, e] of this.shownTexts) if (shown.has(p) && !kept.has(p)) kept.set(p, e);
    this.shownTexts = kept;
  }

  cacheFileText(doc, raw, norm, hash) {
    const st = doc.file?.stat;
    if (this.fileTextCache.size >= 32) this.fileTextCache.delete(this.fileTextCache.keys().next().value);
    this.fileTextCache.set(doc.source.path, { file: doc.file, mtime: st?.mtime ?? null, size: st?.size ?? null, raw, norm, hash });
  }

  cachedFileText(doc) {
    const hit = this.fileTextCache.get(doc.source.path), st = doc.file?.stat;
    return hit && hit.file === doc.file && (!st || (hit.mtime === st.mtime && hit.size === st.size)) && hit.hash === doc.source.documentHash ? hit : null;
  }

  buildDocLookup() {
    const rev = typeof this.workspace?.revision === "number" ? this.workspace.revision : null, docs = this.workspace.documents;
    if (rev !== null && this._docLookup?.revision === rev && this._docLookup.docsMap === docs && this._docLookup.size === docs.size) return this._docLookup;
    const byKey = new Map(), byFile = new Map();
    for (const d of docs.values()) {
      if (d.file) byFile.set(d.file, d);
      if (d.documentKey) (byKey.get(d.documentKey) || byKey.set(d.documentKey, []).get(d.documentKey)).push(d);
    }
    const lookup = { revision: rev, docsMap: docs, size: docs.size, byKey, byFile };
    if (rev !== null) this._docLookup = lookup;
    return lookup;
  }

  clearConfirmation(id) {
    const p = this.confirmations.get(id);
    if (p?.timer) clearTimeout(p.timer);
    this.confirmations.delete(id);
  }

  validDocument(doc) {
    return doc.file.path === doc.source.path && this.app.vault.getAbstractFileByPath(doc.source.path) === doc.file && this.workspace.allowedSource(doc.source.path);
  }

  stayedAt(path) {
    return safe(() => {
      const moves = this.plugin.api?.moves || this.plugin.moves;
      if (!(typeof moves?.ready === "function" ? moves.ready() : moves?.ready)) return false;
      const places = moves.trail(path);
      return places.length === 1 && places[0] === path;
    }, false);
  }

  locate(id, anchor, docLookup = null) {
    if (!this.healthy() || !anchor) return { status: "detached" };
    const sig = anchorIdentity(anchor), prior = this.bindings.get(id);
    const binding = prior?.signature === sig ? prior : null, docs = this.workspace.documents;
    const lookup = () => docLookup || this.buildDocLookup();
    let doc;
    if (anchor.documentKey) {
      const matches = lookup().byKey.get(anchor.documentKey) || [];
      if (matches.length > 1) return { status: "ambiguous" };
      doc = matches[0];
    } else if (binding) {
      const here = docs.get(binding.path);
      doc = here?.file === binding.file ? here : lookup().byFile.get(binding.file);
    } else {
      doc = docs.get(anchor.path) || docs.get(this.movedPath(anchor.path));
    }
    if (binding && doc?.file !== binding.file) {
      if (this.app.vault.getAbstractFileByPath(binding.file.path) === binding.file) return { status: "detached" };
      const path = this.movedPath(binding.path) || binding.path;
      if (!anchor.documentKey) doc = docs.get(path);
      if (doc?.source.path !== path) return { status: "detached" };
      if (path === binding.path && !anchor.documentKey && doc.source.documentHash !== binding.hash && !this.stayedAt(path)) return { status: "detached" };
    }
    if (doc && this.validDocument(doc)) {
      this.bindings.set(id, { signature: sig, file: doc.file, path: doc.source.path, hash: doc.source.documentHash });
      return { status: "located", doc };
    }
    return { status: "detached" };
  }

  sourceFor(values, id) {
    const r = values.parentId ? this.comment(values.documentId) : { id, values };
    return r && !conflict(r) ? this.locate(r.id, r.values.anchor).doc || null : null;
  }

  canDiscuss(doc, actor) {
    return Boolean(doc && this.healthy() && !conflict(doc) && this.validDocument(doc)
      && validLogin(actor) && actor === this.actor() && this.memberIds()?.has(actor) !== false);
  }

  hintPolicyCurrent(doc) {
    const path = doc.source.path;
    return this.workspace.documents.get(path) === doc && this.workspace.documentPolicyCurrent?.(path) === true;
  }

  canPosition(doc, actor) {
    return canEdit(doc, actor) && this.hintPolicyCurrent(doc);
  }

  journalSource(values, id) {
    const d = this.sourceFor(values, id);
    if (d) {
      if (!this.canDiscuss(d, this.actor())) return null;
      const prev = this.comment(id)?.values;
      if (prev && (!equal(prev.anchor, values.anchor) || !equal(prev.range, values.range))) return this.canPosition(d, this.actor()) ? d : null;
      return { id: values.documentId, values: { permission: "team" }, conflicts: {} };
    }
    const o = this.lifecycleWrites.get(id);
    return o ? { id: values.documentId, values: { owner: o, permission: "owner" }, conflicts: {} } : null;
  }

  location(id) {
    if (!this.healthy()) { const c = this.locations.get(id); return c ? published(c) : { status: "detached" }; }
    const root = this.comment(id), found = this.locate(id, root?.values.anchor);
    if (!found.doc) {
      const del = found.status === "detached" && this.healthy() ? this.documentDeleted(id, root?.values.anchor) : null;
      return del ? { status: "deleted", path: del.path, at: del.at, by: del.by } : { status: found.status };
    }
    const c = this.locations.get(id);
    if (!c || c.documentHash !== found.doc.source.documentHash || c.path !== found.doc.source.path || c.anchor !== anchorIdentity(root.values.anchor)
      || c.key !== this.placementBasis(root, found.doc).key) {
      return { status: "pending", path: found.doc.source.path };
    }
    return published(c);
  }

  memberIds() {
    const list = this.plugin.getMembers?.() || [];
    return list.length ? new Set(list.map(m => m?.id)) : null;
  }

  hintsFor(root, doc, memberSet = null) {
    const raw = this.hints.get(root.id);
    if (!raw.length) return raw;
    if (!this.hintPolicyCurrent(doc)) return [];
    const key = root.values.anchor?.documentKey || "";
    const allowed = memberSet || this.memberIds();
    return raw.filter(h => (!key || !h.documentKey || h.documentKey === key) && (!allowed || allowed.has(h.writer)) && canEdit(doc, h.writer));
  }

  deviceId() {
    if (this.device) return this.device;
    let stored = safe(() => String(this.app.loadLocalStorage?.("orbit-comments-device") || ""), "");
    if (!/^[0-9a-f]{8}$/.test(stored)) stored = "";
    const identity = deviceIdOf(this.app);
    const id = identity ? identity.replace(/-/g, "").slice(0, 8) : stored || newId().replace(/-/g, "").slice(0, 8);
    if (stored && stored !== id) this.formerDevice = stored;
    if (stored !== id) safe(() => this.app.saveLocalStorage?.("orbit-comments-device", id));
    return (this.device = id);
  }

  canHint(id) {
    const r = this.comment(id), d = r ? this.locate(id, r.values.anchor).doc : null;
    return this.canDiscuss(d, this.actor()) && this.canPosition(d, this.actor());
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
        const { roots } = this.index(), memberSet = this.memberIds();
        const docLookup = this.buildDocLookup(), shown = this.visiblePaths(), started = Date.now(), onScreen = [], elsewhere = [];
        for (const root of roots) {
          if (this.disposed) return;
          const f = this.locate(root.id, root.values.anchor, docLookup);
          if (f.doc) (shown.has(f.doc.source.path) ? onScreen : elsewhere).push({ root, doc: f.doc });
        }
        const pass = { next: new Map(), texts: new Map(), paths: new Map(), unreadable: new Set(), read: 0, rebuilt: false, memberSet };
        if (!await this.resolveThreads(onScreen, pass)) return;
        if (onScreen.length && elsewhere.length) this.publishLocations(pass, true);
        if (!await this.resolveThreads(elsewhere, pass)) return;
        const changed = this.publishLocations(pass, false);
        this.follower?.retain(roots.map(r => r.id));
        this.keepShownTexts(pass, shown);
        for (const id of [...this.confirmations.keys()]) if (!pass.next.has(id)) this.clearConfirmation(id);
        for (const m of [this.lastLines, this.hintWritten, this.chosen]) {
          for (const id of [...m.keys()]) if (!pass.next.has(id)) m.delete(id);
        }
        if (pass.read > 0) {
          const ms = Date.now() - started;
          if (ms >= 250) this.log().perf("comments.refresh", ms, { threads: roots.length, read: pass.read });
        }
        if (changed || pass.rebuilt) this.writeLocationCache();
        void this.cleanHints().catch(e => this.log().error("comments.hints-clean-failed", e));
      } while (this.pending && !this.disposed);
    })().finally(() => { this.running = null; });
    return this.running;
  }

  async noteText(doc, pass) {
    if (pass.texts.has(doc.file)) return pass.texts.get(doc.file);
    if (pass.unreadable.has(doc.file)) return null;
    try {
      let raw = await this.read(doc.file), hash = digest(raw);
      if (hash !== doc.source.documentHash) { raw = await this.app.vault.read(doc.file); hash = digest(raw); }
      const norm = normalized(raw), text = { raw, norm, hash, path: doc.source.path };
      pass.read++;
      pass.texts.set(doc.file, text);
      if (hash === doc.source.documentHash) this.cacheFileText(doc, raw, norm, hash);
      return text;
    } catch (e) {
      pass.unreadable.add(doc.file);
      this.log().error("comments.read-failed", e, { path: doc.source.path });
      return null;
    }
  }

  followerOf() {
    if (this.disposed) return null;
    return (this.follower ||= anchorFollow().createAnchorFollower(this.app, {
      onCaughtUp: () => this.schedule(),
      perf: (n, ms, d) => { if (ms >= 250) this.log().perf(n, ms, d); },
      onError: (e, d) => this.log().error("comments.follow-failed", e, d),
    }));
  }

  async resolveThreads(threads, pass) {
    for (const { root, doc } of threads) {
      if (this.disposed) return false;
      const path = doc.source.path, hash = doc.source.documentHash;
      (pass.paths.get(path) || pass.paths.set(path, []).get(path)).push(root.id);
      try { await this.placeThread(root, doc, pass); this.misplaced.delete(root.id); }
      catch (e) {
        this.keepPlace(root, path, pass);
        if (this.misplaced.get(root.id) === hash) continue;
        this.misplaced.set(root.id, hash);
        this.log().error("comments.place-failed", e, { path, topicId: root.id });
      }
    }
    return !this.disposed;
  }

  keepPlace(root, path, pass) {
    const cached = this.locations.get(root.id);
    if (cached && cached.path === path && cached.anchor === anchorIdentity(root.values.anchor)) pass.next.set(root.id, cached);
  }

  async placeThread(root, doc, pass) {
    const path = doc.source.path, hash = doc.source.documentHash, anchor = root.values.anchor;
    const mark = this.followerOf()?.mark(root.id) || "", anchorId = anchorIdentity(anchor), cached = this.locations.get(root.id);
    const { hints, base, ext, key } = this.placementBasis(root, doc, pass.memberSet);
    const waiting = ext && !ext.range && ext.key.startsWith("?");
    const keyHit = cached?.key === key || (waiting && (cached?.key === base || cached?.key === `${base}:${ext.key.slice(1)}`));
    const same = cached && cached.documentHash === hash && cached.path === path && cached.anchor === anchorId && keyHit;
    if (same && (cached.mark === mark || (!mark && cached.mark && cached.follow))) {
      pass.next.set(root.id, cached);
      if (this.confirmations.has(root.id)) this.confirm(root, cached, doc, hash, hints);
      return;
    }
    const text = await this.noteText(doc, pass);
    if (!text || !this.healthy() || !this.validDocument(doc) || text.hash !== doc.source.documentHash) return this.keepPlace(root, path, pass);
    const result = this.placeIn(root, text.raw, text.hash, hints, ext), final = await this.followed(root, doc, text, result, hints);
    if (!this.healthy() || (!final && same && cached.follow)) return this.keepPlace(root, path, pass);
    const res = final || result;
    if (res.status === "attached") this.lastLines.set(root.id, res.line);
    else res.lastLine = res.fallback ? res.fallback.line : this.lastLines.get(root.id) ?? lineAt(text.norm, anchor.from);
    if (final) this.confirm(root, res, doc, text.hash, hints);
    else this.clearConfirmation(root.id);
    pass.next.set(root.id, Object.freeze({ ...res, path, documentHash: text.hash, anchor: anchorId, key, mark: final ? mark : null }));
    pass.rebuilt = true;
  }

  async followed(root, doc, text, result, hints = []) {
    const anchor = root.values.anchor, chosen = chosenHint(hints, anchorIdentity(anchor));
    if (anchor.kind !== "range" || (result.exact && (chosen || anchor).documentHash === text.hash)) return result;
    let follow = null;
    try { follow = await this.followerOf()?.follow(root, { path: doc.source.path, raw: text.raw, hash: text.hash, chosen }); }
    catch (e) { this.log().error("comments.follow-failed", e, { path: doc.source.path }); return result; }
    if (!follow) return result;
    if (follow.state === "pending") return null;
    const { from, to, ...summary } = follow;
    if (follow.state === "not-followed") return { ...result, follow: summary };
    if (follow.state === "ended") return { status: follow.reason === "ambiguous" ? "ambiguous" : "detached", follow: summary, ...(result.fallback ? { fallback: result.fallback } : {}) };
    return {
      status: "attached", from, to, line: lineAt(text.norm, from),
      exact: follow.state === "unchanged" && result.exact === true, quote: text.norm.slice(from, to), strong: true, follow: summary,
    };
  }

  extensionOf(root) {
    const a = root?.values?.anchor, r = root?.values?.range;
    return a?.kind === "range" && Array.isArray(root.history) && r && r.anchor === anchorIdentity(a) ? { key: r.anchor, range: r } : null;
  }

  placeIn(root, raw, hash, hints, ext = this.extensionOf(root)) {
    const a = root.values.anchor, chosen = chosenHint(hints, anchorIdentity(a));
    const lookup = list => resolveAnchor(a, raw, list, { documentHash: hash });
    const direct = hints.some(h => h.source === "confirmed") ? lookup(chosen ? [chosen] : []) : null;
    const res = direct && direct.status !== "detached" ? direct : lookup(hints);
    return !ext?.range || chosen ? res : origins().resolveRange(ext.range, raw, res, { key: hash, anchor: a });
  }

  originAt(values, raw, doc, options) {
    const { captureOrigin } = origins();
    if (!values.parentId) {
      const a = values.anchor;
      if (a.kind !== "range") return captureOrigin(raw, { state: "document" });
      const r = this.rangeFor(a, options);
      return captureOrigin(raw, { state: "range", from: a.from, to: r ? a.from + r.length : a.to });
    }
    const root = this.comment(values.documentId);
    if (!root || root.values.anchor?.kind !== "range") return captureOrigin(raw, { state: "document" });
    const hash = digest(raw), c = this.locations.get(root.id), { hints, key, ext } = this.placementBasis(root, doc);
    const place = c?.documentHash === hash && c.anchor === anchorIdentity(root.values.anchor) && c.key === key
      ? c : this.placeIn(root, raw, hash, hints, ext);
    return place.status === "attached" && place.to > place.from
      ? captureOrigin(raw, { state: "range", from: place.from, to: place.to })
      : captureOrigin(raw, { state: "detached", line: place.fallback?.line ?? this.lastLines.get(root.id) ?? 0 });
  }

  rangeFor(a, opts = {}) {
    if (!a || a.kind !== "range") return null;
    const cand = opts.range || this.capturedRange(a);
    if (!cand) return null;
    origins().validateRange(cand);
    return cand.anchor === anchorHash(a) && cand.start.offset === a.from ? cand : null;
  }

  placementOf(values, prev, patch, raw, doc, opts) {
    if (opts.agent != null) agentIdentity().validateAgent(opts.agent);
    if (!prev && values.documentId && raw !== null) patch.origin = this.originAt(values, raw, doc, opts);
    const r = patch.anchor ? this.rangeFor(patch.anchor, opts) : null;
    if (r && values.documentId && !values.parentId) patch.range = r;
    for (const f of ["origin", "range"]) if (Object.hasOwn(patch, f)) values[f] = patch[f];
  }

  publishLocations(pass, partial) {
    let changed = false;
    if (partial) {
      for (const [id, e] of pass.next) {
        const o = this.locations.get(id);
        if (o !== e) { changed ||= !o || !samePublishedLocation(o, e); this.locations.set(id, e); }
      }
      for (const [p, ids] of pass.paths) this.pathTopics.set(p, [...ids]);
    } else {
      changed = pass.next.size !== this.locations.size;
      for (const [id, e] of pass.next) {
        if (changed) break;
        const o = this.locations.get(id);
        changed = !o || !samePublishedLocation(o, e);
      }
      this.locations = pass.next;
      this.pathTopics = pass.paths;
    }
    if (changed) {
      this.locationsVersion++;
      this.queryEpoch++;
      this.app.workspace.trigger("orbit-comments:changed");
    }
    return changed;
  }

  async cleanHints() {
    const actor = this.actor(), device = this.deviceId();
    if (this.cleaning || this.disposed || !this.healthy() || !validLogin(actor)) return;
    const listing = this.index(), now = Date.now(), members = this.memberIds();
    const cleanKey = `${this.hints.version}:${listing.commentsRevision}:${this.workspace.documentsRevision}:${actor}:${device}:${this.formerDevice || ""}:${members ? [...members].join(",") : ""}`;
    if (cleanKey === this.cleanKey && now < this.cleanRecheckAt) return;
    this.cleaning = true;
    let removed = false, recheckAt = now + DAY;
    try {
      if (this.formerDevice) await this.adoptHints(actor, device);
      const { records } = listing, known = this.knownDevices();
      for (const [id, files] of [...this.hints.byTopic]) {
        const hints = [...files.values()], root = records.get(id) || null;
        if (!root && this.journal.heldRecord?.("comment", id)) continue;
        const cold = !root && safe(() => this.journal.isCold?.("comment", id) === true, false);
        const hidden = !root && !cold ? safe(() => this.journal.hidden?.("comment", id) || null) : null;
        const rev = root?.values.anchor?.kind === "range" ? anchorIdentity(root.values.anchor) : "";
        const doc = rev && members && !conflict(root) ? this.locate(id, root.values.anchor).doc : null;
        if (doc && !this.hintPolicyCurrent(doc)) { recheckAt = 0; continue; }
        const chosen = doc ? chosenHint(this.hintsFor(root, doc, members), rev)?.at : undefined;
        const hiddenAt = Date.parse(hidden?.at || ""), undoable = Boolean(hidden) && !(hiddenAt + UNDO_MS < now);
        if (undoable && Number.isFinite(hiddenAt)) recheckAt = Math.min(recheckAt, hiddenAt + UNDO_MS + 1);
        const revAt = root ? lastChangeOf(root, "anchor") : NaN;
        const resAt = root?.values.resolved ? lastChangeOf(root, "resolved") : NaN;
        for (const h of hints) {
          if (h.source === "selected" && (cold || (h.anchorHash === rev && (!chosen || h.at >= chosen)))) continue;
          const own = h.writer === actor && h.device === device, at = Date.parse(h.at);
          const before = m => own || (Number.isFinite(m) && Number.isFinite(at) && at < m);
          const aged = Number.isFinite(at) && now - at > 30 * DAY;
          const obsolete = root ? !rev || (rev !== h.anchorHash && (before(revAt) || aged)) : hidden ? !undoable && (before(hiddenAt) || aged) : !cold && aged;
          const superseded = chosen !== undefined && h.anchorHash === rev && h.at < chosen;
          const settled = (cold && (own || aged)) || (Boolean(root?.values.resolved) && before(resAt)) || superseded;
          const retired = Boolean(known) && !known.has(`${h.writer}\0${h.device}`) && aged;
          if (!obsolete && !settled && !retired) continue;
          const current = () => {
            if (!superseded) return true;
            const live = this.comment(id), roster = this.memberIds();
            return this.healthy() && roster && live && !conflict(live) && anchorIdentity(live.values.anchor) === rev
              && this.locate(id, live.values.anchor).doc === doc && chosenHint(this.hintsFor(live, doc, roster), rev)?.at > h.at;
          };
          if (!this.disposed && await this.hints.remove(id, h.writer, h.device, { notify: false, expected: h, current })) removed = true;
          else recheckAt = 0;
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
    const kids = safe(() => this.app.vault.getAbstractFileByPath?.(place("devices"))?.children || [], []);
    const known = new Set();
    for (const c of Array.isArray(kids) ? kids : []) {
      const m = DEVICE_RECORD.exec(c?.name || "");
      if (m) known.add(`${m[1]}\0${m[2]}`);
    }
    return known.size ? known : null;
  }

  async adoptHints(actor, device) {
    const former = this.formerDevice;
    let moved = false;
    for (const files of [...this.hints.byTopic.values()]) {
      for (const h of [...files.values()]) {
        if (h.writer !== actor || h.device !== former || this.disposed) continue;
        try {
          const current = () => this.actor() === actor && !this.hints.get(h.topicId).some(v => v.writer === actor && v.device === device && v.at >= h.at);
          if (!await this.hints.write({ ...h, device }, { current })) continue;
          if (await this.hints.remove(h.topicId, actor, former, { notify: false, expected: h })) moved = true;
        } catch (e) {
          this.log().error("comments.hints-adopt-failed", e, { topicId: h.topicId });
          if (moved && !this.disposed) this.schedule();
          return;
        }
      }
    }
    this.formerDevice = "";
    if (moved && !this.disposed) this.schedule();
  }

  stampAfter(id, now = Date.now()) {
    const newest = Math.max(0, ...this.hints.get(id).map(h => Date.parse(h.at)).filter(Number.isFinite));
    return new Date(Math.min(Math.max(now, newest + 1), now + DAY)).toISOString();
  }

  confirm(root, res, doc, hash, hints) {
    const dev = this.deviceId();
    const recent = this.hints.get(root.id).some(h => h.device !== dev && Date.now() - Date.parse(h.at) < 600000);
    if (res.status !== "attached" || res.exact || !res.strong || recent || root.values.resolved
      || root.values.anchor?.kind !== "range" || root.values.owner !== this.actor()
      || this.reproducible(root, doc, res, hints)) {
      this.clearConfirmation(root.id);
      return;
    }
    const key = `${hash}:${res.from}:${res.to}`, seen = this.confirmations.get(root.id);
    if (seen?.key !== key) {
      if (seen?.timer) clearTimeout(seen.timer);
      const timer = setTimeout(() => {
        const cur = this.confirmations.get(root.id);
        if (cur?.timer === timer) cur.timer = null;
        this.schedule();
      }, CONFIRM_MS);
      this.confirmations.set(root.id, { key, after: Date.now() + CONFIRM_MS, timer });
    } else if (Date.now() >= seen.after) {
      this.clearConfirmation(root.id);
      this.queueHint(root.id, { path: doc.source.path, documentHash: hash, from: res.from, to: res.to, source: "confirmed" }, 0);
    }
  }

  reproducible(root, doc, res, hints = this.hintsFor(root, doc)) {
    return res.status === "attached" && (res.exact || [root.values.anchor, ...hints].some(b => b.quote === res.quote));
  }

  noteMapped(id, { path, documentHash, from, to } = {}) {
    if (this.disposed || typeof path !== "string" || typeof documentHash !== "string" || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) return;
    const known = this.locations.get(id);
    if ((known?.status === "attached" && known.exact && known.documentHash === documentHash && known.from === from && known.to === to) || this.comment(id)?.values.resolved) return;
    this.queueHint(id, { path, documentHash, from, to, source: "mapped" }, 2000);
  }

  hintIntent(id) {
    return { actor: this.actor(), anchor: anchorIdentity(this.comment(id)?.values.anchor), choice: this.chosen.get(id), hints: this.hints.get(id) };
  }

  hintCurrent(id, intent, doc) {
    if (!this.healthy() || this.actor() !== intent.actor || this.chosen.get(id) !== intent.choice) return false;
    const root = this.comment(id);
    if (!root || conflict(root) || anchorIdentity(root.values.anchor) !== intent.anchor) return false;
    const live = this.locate(id, root.values.anchor).doc;
    return live?.file === doc.file && live.source.path === doc.source.path && this.canDiscuss(live, intent.actor) && this.canPosition(live, intent.actor);
  }

  queueHint(id, target, delay) {
    if (this.chosen.get(id)?.pending) return;
    const existing = this.hintQueue.get(id);
    if (target.source === "confirmed" && existing?.target.source === "mapped") return;
    clearTimeout(existing?.timer);
    target = { ...target, intent: this.hintIntent(id) };
    const wait = Math.max(delay, (this.hintWritten.get(id) || 0) + 10000 - Date.now(), this.removedHintWait(id));
    const timer = setTimeout(() => {
      this.hintQueue.delete(id);
      void this.persistHint(id, target).catch(e => {
        if (!this.disposed) this.log().error("comments.hints-write-failed", e, { topicId: id });
      });
    }, wait);
    this.hintQueue.set(id, { target, timer });
  }

  async persistHint(id, target) {
    const intent = target.intent || this.hintIntent(id), { actor } = intent;
    if (this.disposed || !this.healthy() || !validLogin(actor)) return false;
    const root = this.comment(id);
    if (!root || conflict(root) || root.values.parentId || root.values.documentId !== id
      || root.values.anchor?.kind !== "range" || root.values.resolved || intent.choice?.pending) return false;
    const doc = this.locate(id, root.values.anchor).doc;
    if (!this.canDiscuss(doc, actor) || doc.source.path !== target.path || !this.canPosition(doc, actor)) return false;
    const dev = this.deviceId(), rev = intent.anchor;
    const relevant = h => target.source === "confirmed" || (h.writer === actor && h.device === dev) || (h.source === "selected" && h.anchorHash === rev);
    const prior = intent.hints.filter(relevant);
    const current = () => this.hintCurrent(id, intent, doc) && !this.comment(id).values.resolved && sameArr(prior, this.hints.get(id).filter(relevant));
    if (!current()) return false;
    const raw = await this.app.vault.read(doc.file);
    if (!current() || digest(raw) !== target.documentHash) return false;
    const own = prior.find(h => h.writer === actor && h.device === dev && h.anchorHash === rev);
    const others = this.hintsFor(root, doc).filter(h => h !== own);
    const cur = resolveAnchor(root.values.anchor, raw, others, { documentHash: target.documentHash });
    if (cur.from === target.from && cur.to === target.to && this.reproducible(root, doc, cur, others)) {
      if (own && own.source !== "selected" && await this.hints.remove(id, actor, dev, { current, expected: own })) this.schedule();
      return false;
    }
    const source = own?.source === "selected" ? "selected" : target.source === "confirmed" ? "confirmed" : "mapped";
    let hint = this.buildHint(id, root, doc, raw, target.from, target.to, source, actor, dev);
    if (!hint) return false;
    if (own && ["source", "quote", "prefix", "suffix", "path", "documentKey"].every(k => own[k] === hint[k])) {
      if (own.from === hint.from && own.to === hint.to && own.textHash === hint.textHash) return false;
      hint = { ...hint, at: own.at };
    }
    if (!await this.hints.write(hint, { current })) return false;
    this.hintWritten.set(id, Date.now());
    this.schedule();
    return true;
  }

  async displayQuote(id) {
    const a = this.comment(id)?.values.anchor;
    if (!a || a.kind !== "range") return "";
    const fb = quoteMarkdown(a.quote, 0, a.quote.length) || a.quote;
    try {
      const loc = this.location(id), doc = this.locate(id, a).doc;
      if (loc.status !== "attached" || !doc || loc.to <= loc.from) return fb;
      const hit = this.cachedFileText(doc);
      const raw = hit && hit.hash === loc.documentHash ? hit.raw : await this.app.vault.read(doc.file);
      return (hit?.hash || digest(raw)) === loc.documentHash ? quoteMarkdown(raw, loc.from, loc.to) || fb : fb;
    } catch { return fb; }
  }

  topicHidden(kind, id) { return safe(() => this.journal.hidden?.(kind === "document" ? "comment" : kind, id) || null); }

  memberSignature(members) {
    if (!Array.isArray(members) || !members.length) return "";
    if (this._memberSig?.ref === members && this._memberSig.len === members.length) return this._memberSig.sig;
    const sig = members.map(m => `${m?.id || ""}\0${m?.label || ""}`).join("|");
    this._memberSig = { ref: members, len: members.length, sig };
    return sig;
  }

  query(filters = {}) {
    const unknown = filters && typeof filters === "object" ? Object.keys(filters).filter(k => k !== "operation" && !QUERY_FILTERS.includes(k)) : [];
    if (unknown.length) throw err(`comment.query does not take ${unknown.join(", ")}. It takes ${QUERY_FILTERS.join(", ")}.`, "INVALID_ARGUMENT");
    const api = this.plugin.api;
    if (!api || this.disposed) return [];
    const epoch = safe(() => [
      this.queryEpoch, this.index().commentsRevision, api.journalRevision?.() ?? "",
      this.workspace?.revision ?? "", this.locationsVersion, api.getActor() || "", this.memberSignature(api.getMembers()),
    ].join("\x1f"));
    const req = `${filters?.path ?? ""}\x1f${filters?.member ?? ""}\x1f${filters?.text ?? ""}`;
    const visible = topics => topics.filter(t => t.topicKind !== "decision" || !decisionLinks().decisionDiscussionHidden(this.app, t.record));
    if (epoch !== null && this.queryCache?.epoch === epoch && this.queryCache.results.has(req)) return visible(this.queryCache.results.get(req));
    const result = this.listTopics(api, filters);
    if (epoch !== null) {
      if (this.queryCache?.epoch !== epoch) this.queryCache = { epoch, results: new Map() };
      if (this.queryCache.results.size >= 16) this.queryCache.results.delete(this.queryCache.results.keys().next().value);
      this.queryCache.results.set(req, result);
    }
    return visible(result);
  }

  listTopics(api, filters) {
    const listing = this.index(), asked = typeof filters?.path === "string" ? filters.path : "", path = asked ? this.currentPathOf(asked) : "";
    const comments = path ? this.commentsOnPath(listing, path) : listing.comments;
    const topicIds = { task: new Set(), decision: new Set() };
    for (const r of comments) {
      const tp = commentTopic(r.values);
      if (topicIds[tp.kind] && tp.id) topicIds[tp.kind].add(tp.id);
    }
    const recs = k => [...topicIds[k]].map(id => safe(() => (api.isCold?.(k, id) === true ? null : api.get(k, id)))).filter(Boolean);
    return discussionTopics({
      tasks: recs("task"), decisions: recs("decision"), comments, actor: api.getActor(), members: api.getMembers(),
      location: id => this.location(id), archived: (k, id) => k !== "decision" && this.archived(k, id), hidden: (k, id) => this.topicHidden(k, id), admins: adminsOf(api),
    }, path === asked ? filters : { ...filters, path }).map(t => this.currentTopic(t));
  }

  currentPathOf(p) {
    if (typeof p !== "string" || !p) return p;
    if (safe(() => Boolean(this.app.vault.getAbstractFileByPath?.(p)), true)) return p;
    return this.movedPath(p) || p;
  }

  currentTopic(topic) {
    const cur = topic?.topicKind === "document" ? topic.path : "";
    if (!cur) return topic;
    const moved = v => (v?.anchor && typeof v.anchor.path === "string" && v.anchor.path !== cur ? { ...v, anchor: { ...v.anchor, path: cur } } : v);
    const placed = item => {
      if (!item?.values || typeof item.values !== "object") return item;
      const values = moved(item.values);
      const history = Array.isArray(item.history) ? item.history.map(e => (e?.patch && typeof e.patch === "object" ? { ...e, patch: moved(e.patch) } : e)) : item.history;
      return values === item.values && (!Array.isArray(item.history) || history.every((e, i) => e.patch === item.history[i].patch)) ? item : { ...item, values, history };
    };
    return Object.fromEntries(Object.entries(topic).map(([k, v]) => [k, Array.isArray(v) ? v.map(placed) : placed(v)]));
  }

  commentsOnPath(listing, path) {
    const placed = new Set(), here = new Set(this.pathTopics.get(path) || []);
    for (const [p, ids] of this.pathTopics) if (p !== path) for (const id of ids) placed.add(id);
    return listing.comments.filter(r => {
      const id = r.values?.documentId;
      if (!id || here.has(id)) return true;
      if (placed.has(id)) return false;
      const root = listing.records.get(id);
      return !root || !this.bindings.has(id) || root.values?.anchor?.path === path || this.bindings.get(id)?.path === path;
    });
  }

  archived(kind, id) {
    if (kind === "task") return Boolean(this.workspace.archivedIds?.has(id)) && !this.plugin.api?.get("task", id);
    if (kind === "decision") {
      const record = this.plugin.api?.get("decision", id);
      return record ? decisionLinks().decisionFrozen(this.app, record) : Boolean(this.topicHidden(kind, id));
    }
    if (kind !== "document") return false;
    const root = this.comment(id), a = root?.values.anchor;
    if (!root) return Boolean(this.topicHidden("document", id));
    if (!a?.path || this.locate(id, a).status !== "detached") return false;
    const bound = this.bindings.get(id)?.file, moved = this.movedPath(a.path);
    return archivedNote(a.path, this.app) || Boolean(moved && archivedNote(moved, this.app)) || Boolean(bound && archivedNote(bound.path, this.app))
      || Boolean(this.workspace.movedToArchive?.(a.path)) || ["archived", "deleted"].includes(this.lifecycleStatus(a.path)?.state)
      || Boolean(this.healthy() && this.documentDeleted(id, a));
  }

  ownerConflictOk(kind, r) {
    return kind === "document" && r.values.owner === this.actor() && Object.keys(r.conflicts).every(f => f === "text" || f === "deleted");
  }

  targetRec(kind, id) { return kind === "document" ? this.comment(id) : this.plugin.api.get(kind, id); }

  revision(kind, id) {
    const r = this.targetRec(kind, id);
    if (!r || (conflict(r) && !this.ownerConflictOk(kind, r))) throw new Error("The comment topic is unavailable or conflicted.");
    const src = kind === "document" ? this.sourceFor(r.values, r.id)?.source : r.source;
    return { expectedTopicHeads: [...r.heads], ...(src ? { expectedSourceHash: src.documentHash } : {}) };
  }

  canWrite(kind, id) {
    if (!this.healthy()) return false;
    const r = this.targetRec(kind, id), actor = this.actor();
    if (kind === "decision" && decisionLinks().decisionFrozen(this.app, r)) return false;
    return kind === "document" ? Boolean(r && (!conflict(r) || this.ownerConflictOk(kind, r)) && this.canDiscuss(this.sourceFor(r.values, id), actor)) : canEdit(r, actor);
  }

  async capture({ path, expectedHash, from = 0, to = 0, mode = "text" }) {
    const doc = this.workspace.documents.get(path);
    if (!doc || !this.healthy() || doc.source.documentHash !== expectedHash) throw new Error("Save and reindex the document before capturing a comment.");
    const raw = await this.verify(doc, this.actor(), expectedHash);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) throw new Error("Selection is outside the saved document.");
    if (from === to) return captureAnchor(path, raw, { from: 0, to: 0, documentKey: doc.documentKey });
    const text = normalized(raw);
    if (to > text.length) throw new Error("Selection is outside the saved document.");
    const { legacyEnd, captureRange } = origins();
    const anchor = captureAnchor(path, raw, { from, to: legacyEnd(text, from, to), documentKey: doc.documentKey });
    this.rememberRange(anchor, captureRange(raw, anchor, { from, to, mode: mode === "structure" ? "structure" : "text" }));
    return anchor;
  }

  rememberRange(a, range) {
    const now = Date.now();
    for (const [k, e] of this.capturedRanges) {
      if (now - e.at > HOUR || this.capturedRanges.size >= 64) this.capturedRanges.delete(k);
      else break;
    }
    this.capturedRanges.set(anchorHash(a), { range, at: now });
  }

  capturedRange(a) {
    if (!a || a.kind !== "range") return null;
    const e = this.capturedRanges.get(anchorHash(a));
    return e && Date.now() - e.at <= HOUR ? e.range : null;
  }

  async verify(doc, actor, expectedHash) {
    if (!this.healthy() || typeof expectedHash !== "string" || expectedHash !== doc.source.documentHash) {
      throw new Error("Source revision changed. Refresh and review before commenting.");
    }
    const check = () => {
      this.workspace.assertSourceEditor(doc, doc.file, actor);
      if (!this.canDiscuss(doc, actor)) throw err("Orbit could not confirm your team membership, so the discussion is unchanged.", "FORBIDDEN");
    };
    check();
    const raw = await this.app.vault.read(doc.file);
    check();
    if (digest(raw) !== expectedHash) throw new Error("Source revision changed. Refresh and review before commenting.");
    return raw;
  }

  async verifyTopic(cur, actor, expectedHash, checkHash, msg = "Source revision changed. Refresh before commenting.") {
    if (cur.kind === "decision") decisionLinks().assertDecisionDiscussion(this.app, cur);
    assertCanEdit(cur, actor);
    if (!cur.source) return;
    if (checkHash && cur.source.documentHash !== expectedHash) throw new Error(msg);
    await this.workspace.verifyCandidate(cur, actor);
  }

  async mutate(id, patch, options = {}) {
    validateFields("comment", patch);
    patch = clone(patch);
    options = reviewed(options);
    const actor = this.actor(), prev = this.comment(id);
    if (!Array.isArray(options.expectedHeads)) throw new Error("Provide expectedHeads for a comment write.");
    if (!heads(prev?.heads, options.expectedHeads)) throw new Error("Comment changed. Refresh and review before saving.");
    if (prev && prev.values.owner !== actor && !(!Object.hasOwn(patch, "text") && this.isAdmin(actor))) throw new Error("Only the comment owner can edit it.");
    if (prev && TOPIC_LINK_FIELDS.some(f => Object.hasOwn(patch, f) && patch[f] !== (prev.values[f] || ""))) throw new Error("Comment topic and parent are immutable.");
    const values = { ...prev?.values, ...clone(patch) }, doc = this.sourceFor(values, id);
    if (!doc) {
      if (prev && Object.keys(patch).length && Object.keys(patch).every(f => LIFECYCLE_FIELDS.includes(f))) {
        return this.mutateDetached(id, patch, options, prev, actor);
      }
      throw new Error("Document identity is detached or ambiguous. Explicitly reattach it before writing.");
    }
    const verifySource = async () => {
      const raw = await this.verify(doc, actor, options.expectedSourceHash);
      if (prev && (Object.hasOwn(patch, "anchor") || Object.hasOwn(patch, "range"))) {
        assertCanEdit(doc, actor);
        assertCanEdit(this.workspace.documentSnapshot(doc.source.path, raw), actor);
      }
      return raw;
    };
    const raw = await verifySource();
    if (patch.anchor) {
      validateAnchor(patch.anchor);
      if (!equal(captureAnchor(doc.source.path, raw, { from: patch.anchor.from, to: patch.anchor.to, documentKey: doc.documentKey }), patch.anchor)) {
        throw new Error("The captured document anchor changed. Capture it again.");
      }
    }
    this.placementOf(values, prev, patch, raw, doc, options);
    const check = async () => {
      if (this.plugin.commentsService !== this || this.disposed) throw new Error("Comments provider changed. Review before saving.");
      if (values.parentId) {
        const root = this.comment(values.documentId);
        if (!root || !heads(root.heads, options.expectedTopicHeads)) throw new Error("Document thread changed. Review it before replying.");
        if (!prev && root.values.resolved) throw new Error("Reopen the resolved thread before replying.");
        if (!prev && !heads(this.comment(values.parentId)?.heads, options.expectedParentHeads)) throw new Error("Reply target changed. Review it before replying.");
      }
      await verifySource();
      if (this.sourceFor(values, id)?.file !== doc.file) throw new Error("Document identity changed before commenting.");
      await options.beforeWrite?.();
    };
    const res = await this.plugin.withJournal(() => this.journal.mutate("comment", id, patch, { ...options, beforeWrite: check }));
    this.schedule();
    return res;
  }

  async mutateDetached(id, patch, options, prev, actor) {
    const rootOf = v => this.comment(v.parentId ? v.documentId : id), root = rootOf(prev.values);
    if (!root || conflict(root) || !this.healthy()) throw new Error("The comment topic is unavailable or conflicted.");
    if (root.values.owner !== actor && !this.isAdmin(actor)) throw new Error("Only the thread owner or an admin can change a comment whose document is gone.");
    const check = async () => {
      this.assertLive(null, actor, "Comments provider changed. Review before saving.");
      const cur = rootOf(prev.values);
      if (!cur || conflict(cur) || (cur.values.owner !== actor && !this.isAdmin(actor))) throw new Error("The comment topic is unavailable or conflicted.");
      await options.beforeWrite?.();
    };
    await check();
    this.placementOf(prev.values, prev, patch, null, null, options);
    this.lifecycleWrites.set(id, root.values.owner);
    try {
      const res = await this.plugin.withJournal(() => this.journal.mutate("comment", id, patch, { ...options, beforeWrite: check }));
      this.schedule();
      return res;
    } finally { this.lifecycleWrites.delete(id); }
  }

  async add({ id = newId(), topicKind, topicId, text, parentId = "", anchor, ...options }) {
    validateFields("comment", { text, parentId });
    options = reviewed(options);
    if (topicKind === "document") {
      if (anchor && topicId) throw new Error("New document threads cannot reuse a topic ID.");
      if (!topicId && parentId) throw new Error("A new document thread cannot have a parent.");
      const root = topicId ? this.comment(topicId) : null;
      if (topicId && (!root || conflict(root) || !heads(root.heads, options.expectedTopicHeads))) throw new Error("Document thread changed. Review it before replying.");
      return this.mutate(id, {
        taskId: "", decisionId: "", documentId: topicId || id, parentId: topicId ? parentId || topicId : "",
        anchor: topicId ? null : anchor, text, deleted: false, resolved: false,
      }, { ...options, expectedHeads: [] });
    }
    if (topicKind !== "task" && topicKind !== "decision") throw new Error("Unknown comment topic.");
    const api = this.plugin.api, actor = api.getActor();
    let topic = api.get(topicKind, topicId);
    if (!topic || !heads(topic.heads, options.expectedTopicHeads)) throw new Error("Topic changed. Review before commenting.");
    if (parentId && !heads(this.comment(parentId)?.heads, options.expectedParentHeads)) throw new Error("Reply target changed. Review before replying.");
    if (topic.source) {
      if (topic.source.documentHash !== options.expectedSourceHash) throw new Error("Source revision changed. Refresh before commenting.");
      await this.workspace.verifyCandidate(topic, actor);
      topic = await this.workspace.pinTask(topicId, { expectedHeads: options.expectedTopicHeads });
    }
    const beforeWrite = async () => {
      this.assertLive(api, actor);
      const cur = api.get(topicKind, topicId);
      if (!cur || !heads(cur.heads, topic.heads)) throw new Error("Topic changed. Review before commenting.");
      if (parentId && !heads(this.comment(parentId)?.heads, options.expectedParentHeads)) throw new Error("Reply target changed. Review before replying.");
      await this.verifyTopic(cur, actor, options.expectedSourceHash, false);
    };
    await beforeWrite();
    const patch = { taskId: topicKind === "task" ? topicId : "", decisionId: topicKind === "decision" ? topicId : "", parentId, text, deleted: false };
    this.placementOf({}, null, patch, null, null, options);
    return this.plugin.mutate("comment", id, patch, { expectedHeads: [], beforeWrite, ...(options.agent ? { agent: options.agent } : {}) });
  }

  async edit(id, patch, options) {
    if (!patch || Object.keys(patch).some(k => k !== "text" && k !== "deleted")) throw new Error("Comment edits support text and deleted only.");
    const rec = this.comment(id);
    if (!rec || !Array.isArray(options?.expectedHeads)) throw new Error("Query the comment and provide expectedHeads.");
    if (rec.values.owner !== this.plugin.api?.getActor?.() && (Object.hasOwn(patch, "text") || !this.isAdmin())) throw new Error("Only the comment owner can edit it.");
    return this.update(id, patch, options);
  }

  async update(id, patch, options) {
    validateFields("comment", patch);
    patch = clone(patch);
    options = reviewed(options);
    const rec = this.comment(id), api = this.plugin.api, actor = api.getActor();
    if (rec.values.documentId) return this.plugin.mutate("comment", id, patch, options);
    const topic = commentTopic(rec.values);
    const beforeWrite = async () => {
      this.assertLive(api, actor);
      const cur = api.get(topic.kind, topic.id);
      if (!cur || !heads(cur.heads, options.expectedTopicHeads)) throw new Error("Topic changed. Review before commenting.");
      await this.verifyTopic(cur, actor, options.expectedSourceHash, true);
      await options.beforeWrite?.();
    };
    await beforeWrite();
    this.placementOf(rec.values, rec, patch, null, null, options);
    return this.plugin.mutate("comment", id, patch, { ...options, beforeWrite });
  }

  async resolve(id, resolved, options) {
    const rec = this.comment(id), actor = this.plugin.api?.getActor?.();
    if (!rec || rec.values.parentId || typeof resolved !== "boolean" || !Array.isArray(options?.expectedHeads)) {
      throw new Error("Resolve a root comment with explicit expectedHeads.");
    }
    if (rec.values.owner !== actor && !this.isAdmin(actor)) throw new Error("Only the comment owner can resolve it.");
    return this.update(id, { resolved }, options);
  }

  async remove(id, options = {}) {
    const rec = this.comment(id);
    if (!rec) throw new Error("This item no longer exists. Refresh to see the current list.");
    if (!Array.isArray(options.expectedHeads)) throw new Error("Query the comment and provide expectedHeads.");
    if (rec.values.owner !== this.actor() && !this.isAdmin()) throw new Error("Only the comment owner can delete it.");
    if (typeof this.plugin.purge !== "function") throw new Error("Update Orbit Identity to delete comments.");
    const keys = await this.plugin.purge("comment", id, { expectedHeads: [...options.expectedHeads] });
    let moved = false;
    for (const k of Array.isArray(keys) ? keys : []) {
      if (!String(k).startsWith("comment/")) continue;
      const rem = String(k).slice(8);
      moved ||= this.locations.delete(rem);
      this.bindings.delete(rem);
      this.clearConfirmation(rem);
    }
    if (moved && !this.disposed) this.app.workspace.trigger("orbit-comments:changed");
    this.schedule();
    return keys;
  }

  pendingUndo(ids, now = Date.now()) {
    if (this.disposed) return null;
    const actor = this.actor();
    let best = null;
    for (const id of ids || []) {
      const rec = this.comment(id);
      const hidden = rec ? null : safe(() => this.journal.hidden?.("comment", id) || null);
      const f = recentDeletion(rec, hidden, actor, now);
      if (f && (!best || f.until > best.until)) best = { id, ...f };
    }
    return best;
  }

  async undo(id) {
    const rec = this.comment(id), actor = this.actor(), admin = this.isAdmin(actor);
    if (!rec) {
      const h = this.journal.hidden?.("comment", id);
      if (!h) throw new Error("This item no longer exists. Refresh to see the current list.");
      if (h.actor !== actor && !admin) throw new Error("Only the member who deleted these items can restore them.");
      if (typeof this.plugin.restore !== "function") throw new Error("Update Orbit Identity to delete comments.");
      const keys = await this.plugin.restore(h.receipt);
      this.schedule();
      return keys;
    }
    if (rec.values.owner !== actor && !admin) throw new Error("Only the comment owner can edit it.");
    if (!rec.values.deleted) return rec;
    const tp = commentTopic(rec.values);
    return this.edit(id, { deleted: false }, { ...this.revision(tp.kind, tp.id), expectedHeads: rec.heads });
  }

  async reattach(id, anchor, options) {
    this.docRoot(id);
    return this.mutate(id, { anchor }, options);
  }

  async changeRange(id, anchor, options = {}) {
    const root = this.docRoot(id), actor = this.actor();
    validateAnchor(anchor);
    if (anchor.kind !== "range") throw new Error("Select the new passage first.");
    if (root.values.anchor?.kind !== "range") throw new Error("A comment on the whole document has no range to change.");
    if (conflict(root)) throw new Error("The comment topic is unavailable or conflicted.");
    const doc = this.locate(id, root.values.anchor).doc;
    if (!doc || !this.healthy() || !this.validDocument(doc) || doc.source.path !== anchor.path) throw new Error("Select the new passage in the thread's document.");
    if (!this.canDiscuss(doc, actor) || !this.canPosition(doc, actor)) throw new Error("Only members who may edit the document can change a comment's range.");
    clearTimeout(this.hintQueue.get(id)?.timer);
    this.hintQueue.delete(id);
    this.clearConfirmation(id);
    const choice = { pending: true };
    this.chosen.set(id, choice);
    try {
      if (root.values.owner === actor || this.isAdmin(actor)) {
        const record = await this.reattach(id, anchor, { expectedSourceHash: anchor.documentHash, expectedHeads: [...root.heads], ...reviewed(options) });
        return { id, mode: "anchor", record };
      }
      const intent = this.hintIntent(id), current = () => this.hintCurrent(id, intent, doc);
      const raw = await this.app.vault.read(doc.file);
      const changed = "Source revision changed. Refresh and review before commenting.";
      if (!current() || digest(raw) !== anchor.documentHash || !validLogin(actor)) throw new Error(changed);
      const cut = (options.range || this.capturedRange(anchor))?.length > anchor.quote.length;
      const hint = cut ? null : this.buildHint(id, root, doc, raw, anchor.from, anchor.to, "selected", actor, this.deviceId());
      if (!hint) throw new Error("This passage is too long to keep as a comment range.");
      if (!await this.hints.write(hint, { current })) throw new Error(changed);
      this.hintWritten.set(id, Date.now());
      this.schedule();
      return { id, mode: "hint" };
    } finally { choice.pending = false; }
  }

  canChangeRange(id) {
    const r = this.comment(id);
    return Boolean(r && !conflict(r) && r.values.documentId === id && !r.values.parentId && r.values.anchor?.kind === "range" && this.canHint(id));
  }

  reactions(id) { return reactionSummary(this.index().reactionsOf.get(id) || [], id, this.actor()); }

  async react(id, value, options = {}) {
    validateFields("reaction", { commentId: id, value });
    options = reviewed(options);
    const api = this.plugin.api, actor = this.actor(), rec = this.comment(id);
    if (!rec || !Array.isArray(options.expectedHeads) || !Array.isArray(options.expectedCommentHeads)) {
      throw new Error("Review comment and own reaction revisions before reacting.");
    }
    const expectedCommentHeads = [...options.expectedCommentHeads], topic = commentTopic(rec.values);
    const check = async () => {
      if (!this.healthy()) throw new Error("Comments provider or actor changed before saving.");
      this.assertLive(api, actor);
      const cur = this.comment(id);
      if (!cur || conflict(cur) || cur.values.deleted || !heads(cur.heads, expectedCommentHeads)) throw new Error("Comment changed. Review before reacting.");
      const target = this.targetRec(topic.kind, topic.id);
      if (!target || conflict(target) || !heads(target.heads, options.expectedTopicHeads)) throw new Error("Topic changed. Review before reacting.");
      if (topic.kind === "document") {
        const doc = this.sourceFor(cur.values, id);
        if (!doc) throw new Error("Document identity is unavailable.");
        await this.verify(doc, actor, options.expectedSourceHash);
      } else {
        await this.verifyTopic(target, actor, options.expectedSourceHash, true, "Source revision changed. Refresh before reacting.");
      }
    };
    await check();
    return this.plugin.withJournal(() => this.journal.mutate("reaction", `${id}--${actor}`, { commentId: id, value }, {
      expectedHeads: options.expectedHeads, resolve: options.resolve === true, beforeWrite: check,
    }));
  }

  async open(id, { source = false, anchor = null } = {}) {
    const rec = this.comment(id);
    if (!rec) throw new Error("Comment is unavailable.");
    const topic = commentTopic(rec.values);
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
      return typeof api.reveal === "function" ? api.reveal({ topicId: topic.id, commentId: id }) : api.open({ topicId: topic.id, anchor });
    }
    await this.refresh();
    const loc = this.location(topic.id), root = this.comment(topic.id), doc = this.sourceFor(root?.values || {}, topic.id);
    if (!doc || !CACHED_STATUSES.has(loc.status)) throw new Error("Source identity is unavailable. No other file was opened.");
    if (digest(await this.app.vault.read(doc.file)) !== loc.documentHash || !this.validDocument(doc)) throw new Error("Source changed. Refresh before opening.");
    const leaf = this.app.workspace.getLeavesOfType?.("markdown").find(l => l.view.file === doc.file) || this.app.workspace.getLeaf("tab");
    return leaf.openFile(doc.file, { eState: { line: loc.status === "attached" ? loc.line : loc.lastLine || 0 } });
  }

  refuseChosenAuthors(input) {
    const chosen = ["authors", "author", "actor", "owner"].filter(k => Object.hasOwn(input || {}, k));
    if (chosen.length) throw err(`The operator is the member of this device; remove ${chosen.join(", ")} from the request.`, "INVALID_ARGUMENT");
  }

  attribution(r) { const v = r?.values; return Array.isArray(v?.authors) && v.authors.length && v.agent ? { authors: v.authors, agent: v.agent } : null; }
  threadsRevision() { return `${this.index().commentsRevision}:${this.locationsVersion}`; }
  threadPath(id) {
    const loc = this.location(id), anchored = this.comment(id)?.values.anchor?.path || "";
    return loc.path || this.bindings.get(id)?.path || (anchored && this.movedPath(anchored)) || anchored;
  }

  async threadModels(roots, listing) {
    const replies = new Map(roots.map(r => [r.id, []])), texts = new Map();
    for (const r of listing.comments) if (r.values.parentId && replies.has(r.values.documentId)) replies.get(r.values.documentId).push(r);
    const textOf = async path => {
      if (texts.has(path)) return texts.get(path);
      let entry = { text: null, key: "" };
      const shown = path ? this.shownTexts.get(path) : null, doc = path ? this.workspace.documents.get(path) : null;
      if (shown && doc && shown.hash === doc.source.documentHash) entry = { text: shown.text, key: shown.hash };
      else if (doc && this.validDocument(doc)) {
        const hit = this.cachedFileText(doc);
        if (hit) entry = { text: hit.norm, key: hit.hash };
        else {
          try {
            const raw = await this.read(doc.file), norm = normalized(raw), key = digest(raw);
            this.cacheFileText(doc, raw, norm, key);
            entry = { text: norm, key };
          } catch {}
        }
      }
      texts.set(path, entry);
      return entry;
    };
    const states = safe(() => documentStates().documentStates(this.app));
    const models = [];
    for (const root of roots) {
      const path = this.threadPath(root.id), loc = this.location(root.id);
      const src = await textOf(loc.status === "attached" || loc.fallback ? path : "");
      const usable = src.text !== null && src.key === loc.documentHash ? src : { text: null, key: "" };
      const document = this.documentOfThread(root, path, loc, states);
      const shownPath = loc.status !== "attached" && document.path && document.path !== path ? document.path : path;
      const describe = ({ text, key }) => readModel().threadModel(root, replies.get(root.id), {
        path: shownPath, location: loc, text, textKey: key,
        mode: this.extensionOf(root)?.range?.mode || "text", reactionsOf: id => this.reactions(id), document, held: this.heldIn("document", root.id),
      });
      try { models.push(describe(usable)); }
      catch (e) {
        this.log().error("comments.thread-failed", e, { path, topicId: root.id });
        models.push(describe({ text: null, key: "" }));
      }
    }
    return models;
  }

  heldComments() {
    const recs = safe(() => ((typeof this.journal?.held === "function" ? this.journal.held() : this.plugin.api?.held?.())?.records || []).filter(e => e.kind === "comment"), []);
    const sig = recs.map(e => `${e.key}:${e.hold}:${(e.paths || []).join(",")}`).join("|");
    if (this.heldCache?.signature !== sig) {
      const known = this.heldCache?.facts, facts = new Map();
      for (const e of recs) {
        const prev = known?.get(e.id), paths = e.paths || [];
        const fact = sameArr(prev?.paths, paths) ? prev : { id: e.id, paths: [...paths] };
        facts.set(e.id, Object.assign(fact, { hold: e.hold, reason: e.reason }));
      }
      this.heldCache = { signature: sig, facts, list: [...facts.values()] };
    }
    const { list } = this.heldCache, unread = list.filter(f => !f.read && !f.reading);
    if (unread.length && !this.disposed) void this.readHeld(unread);
    return list;
  }

  async readHeld(list) {
    let changed = false;
    for (const fact of list) fact.reading = true;
    for (const fact of list) {
      let complete = true;
      for (const path of fact.paths) {
        try {
          const v = JSON.parse(await this.app.vault.adapter.read(path));
          if (v?.entity !== "comment" || v.entityId !== fact.id) continue;
          if (typeof v.at === "string" && (!fact.at || v.at < fact.at)) { fact.at = v.at; changed = true; }
          if (typeof v.actor === "string" && !fact.actor) { fact.actor = v.actor; changed = true; }
          const p = v.patch && typeof v.patch === "object" ? v.patch : {};
          for (const f of TOPIC_LINK_FIELDS) if (typeof p[f] === "string" && p[f] && !fact[f]) { fact[f] = p[f]; changed = true; }
        } catch { complete = false; }
      }
      fact.reading = false;
      if (complete || (fact.tries = (fact.tries || 0) + 1) >= 3) fact.read = true;
    }
    if (changed && !this.disposed) {
      this.schedule();
      this.app.workspace.trigger("orbit-comments:changed");
    }
  }

  heldIn(kind, id) {
    const field = kind === "document" ? "documentId" : kind === "decision" ? "decisionId" : "taskId";
    return this.heldComments().filter(f => f[field] === id && f.id !== id)
      .map(f => ({ id: f.id, parentId: f.parentId || "", at: f.at || "", actor: f.actor || "", hold: f.hold, reason: f.reason }));
  }

  documentOfThread(root, path, loc, states) {
    const gone = this.archived("document", root.id);
    const info = safe(() => states?.stateOf(path || root.values.anchor?.path || ""), null) || { state: "unknown", path };
    let state = info.state;
    if (gone && ["live", "restored", "unknown"].includes(state)) state = "archived";
    else if (!gone && state === "unknown" && (loc?.status === "attached" || loc?.status === "pending")) state = "live";
    const kept = safe(() => this.plugin.api?.references?.recordState?.("comment", root.id)?.state === "kept", false);
    return { state, path: info.path || path, at: info.at || null, by: info.by || null, kept };
  }

  async threads(filters = {}) {
    const { threadFilter, threadMatches, byActivity, afterCursor, cursorOf } = readModel(), spec = threadFilter(filters), asked = spec.path;
    if (asked) spec.path = this.currentPathOf(asked);
    if (asked && asked !== spec.path && spec.state !== "open") await this.thawThreads(asked);
    if (!this.healthy()) throw err("Comments are not ready. Try again once the vault has loaded.", "NOT_READY");
    if (spec.path && spec.state !== "open") await this.thawThreads(spec.path);
    await this.refresh();
    const listing = this.index();
    const roots = listing.roots.filter(r => !spec.path || this.threadPath(r.id) === spec.path || this.movedPath(r.values.anchor?.path || "") === spec.path);
    const models = (await this.threadModels(roots, listing)).filter(t => threadMatches(t, spec)).sort(byActivity);
    const page = models.filter(t => afterCursor(t, spec.cursor)).slice(0, spec.limit), last = page.at(-1);
    return { threads: page, next: last && models.indexOf(last) < models.length - 1 ? cursorOf(last) : null, total: models.length, revision: this.threadsRevision() };
  }

  async thawThreads(path) {
    const spec = { kind: "thread", path };
    try {
      return this.journal.coldTopics?.(spec)?.count > 0
        ? await (typeof this.plugin.thaw === "function" ? this.plugin.thaw(spec) : this.journal.thaw(spec))
        : 0;
    } catch (e) { this.log().error("comments.thaw-failed", e, { path }); return 0; }
  }

  async pathThreads(path, { thaw = false } = {}) {
    if (typeof path !== "string" || !path || !this.healthy()) return [];
    if (thaw) await this.thawThreads(path);
    await this.refresh();
    const listing = this.index();
    return this.threadModels(listing.roots.filter(r => this.threadPath(r.id) === path && !this.archived("document", r.id)), listing);
  }

  async thread(id) {
    const root = this.docRoot(id, "No document thread has this ID.", "NOT_FOUND");
    await this.refresh();
    return (await this.threadModels([this.comment(id) || root], this.index()))[0];
  }

  async sourceOf(path) {
    if (typeof path !== "string" || !path) throw err("Give the document's path.", "INVALID_ARGUMENT");
    if (archivedNote(path, this.app)) throw err("This document is archived; agents do not comment there.", "HIDDEN_PATH");
    const readDoc = async () => {
      const d = this.workspace.documents.get(path);
      return d && this.validDocument(d) ? { doc: d, raw: await this.app.vault.read(d.file) } : null;
    };
    let found = await readDoc();
    if (!found || digest(found.raw) !== found.doc.source.documentHash) { await this.workspace.scan(); found = await readDoc(); }
    if (!found) throw err("This document does not exist or is outside the shared workspace.", "NOT_FOUND");
    const hash = digest(found.raw);
    if (hash !== found.doc.source.documentHash) throw err("The document changed while it was read. Try again.", "CONFLICT");
    return { doc: found.doc, raw: found.raw, hash };
  }

  async select({ path, selector } = {}) {
    const { doc, raw, hash } = await this.sourceOf(path), text = normalized(raw), target = selectors().resolveSelector(raw, selector);
    const whole = target.mode === "document";
    return {
      path: doc.source.path, documentHash: hash, mode: target.mode, from: whole ? 0 : target.from, to: whole ? 0 : target.to,
      startLine: whole ? null : lineAt(text, target.from) + 1,
      endLine: whole ? null : lineAt(text, Math.max(target.from, target.to - 1)) + 1,
      quote: whole ? "" : origins().excerpt(text, target.from, target.to), length: whole ? 0 : target.to - target.from,
    };
  }

  async post(input = {}) {
    this.refuseChosenAuthors(input);
    const { path, selector, text, agent } = input, known = agentIdentity().validateAgent(agent);
    if (typeof text !== "string" || !text.trim()) throw err("Write the comment's text.", "INVALID_ARGUMENT");
    const { doc, raw, hash } = await this.sourceOf(path), target = selectors().resolveSelector(raw, selector), whole = target.mode === "document";
    const anchor = await this.capture({ path: doc.source.path, expectedHash: hash, from: whole ? 0 : target.from, to: whole ? 0 : target.to, mode: target.mode === "structure" ? "structure" : "text" });
    return this.thread((await this.add({ topicKind: "document", text, anchor, expectedSourceHash: hash, agent: known })).id);
  }

  async reply(input = {}) {
    this.refuseChosenAuthors(input);
    const { threadId, parentId = "", text, agent, expectedHeads } = input, known = agentIdentity().validateAgent(agent);
    if (typeof text !== "string" || !text.trim()) throw err("Write the reply's text.", "INVALID_ARGUMENT");
    if (!Array.isArray(expectedHeads)) throw err("Read the thread, then give expectedHeads of the comment you answer.", "INVALID_ARGUMENT");
    const root = this.docRoot(threadId, "No document thread has this ID.", "NOT_FOUND");
    const parent = parentId ? this.comment(parentId) : root;
    if (!parent || parent.values.documentId !== threadId) throw err("The comment you answer is not in this thread.", "NOT_FOUND");
    const located = this.sourceFor(root.values, threadId);
    if (!located) throw err("The thread's document is gone or ambiguous; a reply needs the document.", "CONFLICT");
    const { hash } = await this.sourceOf(located.source.path);
    await this.add({
      topicKind: "document", topicId: threadId, parentId: parent.id, text,
      expectedTopicHeads: parent === root ? [...expectedHeads] : [...root.heads],
      expectedParentHeads: [...expectedHeads], expectedSourceHash: hash, agent: known,
    });
    return this.thread(threadId);
  }

  async setState(input = {}) {
    this.refuseChosenAuthors(input);
    const { id, agent, expectedHeads } = input, known = agentIdentity().validateAgent(agent);
    const fields = LIFECYCLE_FIELDS.filter(k => input[k] !== undefined);
    if (fields.length !== 1 || typeof input[fields[0]] !== "boolean") throw err("Give exactly one of resolved or deleted, as true or false.", "INVALID_ARGUMENT");
    if (!Array.isArray(expectedHeads)) throw err("Read the thread, then give expectedHeads of the comment you change.", "INVALID_ARGUMENT");
    const rec = this.comment(id);
    if (!rec || !rec.values.documentId) throw err("No document comment has this ID.", "NOT_FOUND");
    const rootId = rec.values.documentId, root = this.comment(rootId);
    if (!root) throw err("No document thread has this ID.", "NOT_FOUND");
    const located = this.sourceFor(root.values, rootId), src = located ? await this.sourceOf(located.source.path) : null;
    const rev = { expectedHeads: [...expectedHeads], expectedTopicHeads: [...root.heads], ...(src ? { expectedSourceHash: src.hash } : {}), agent: known };
    if (fields[0] === "resolved") await this.resolve(id, input.resolved, rev);
    else await this.edit(id, { deleted: input.deleted }, rev);
    return this.thread(rootId);
  }

  dispose() {
    if (this.disposed) return;
    this.closeLocationCache();
    this.disposed = true;
    clearTimeout(this.timer);
    safe(() => this.follower?.dispose());
    this.follower = null;
    for (const ref of this.refs || []) this.app.workspace.offref?.(ref);
    for (const ref of this.fileRefs || []) this.app.vault.offref?.(ref);
    for (const { timer } of [...this.hintQueue.values(), ...this.confirmations.values()]) if (timer) clearTimeout(timer);
    for (const k of SERVICE_MAPS) this[k].clear();
    this.hints.dispose();
    const logger = this.logger;
    this.logger = null;
    safe(() => logger?.dispose?.());
  }
}

module.exports = { CommentsService, discussionTopics };
