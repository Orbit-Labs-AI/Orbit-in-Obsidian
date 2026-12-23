"use strict";

const { newId } = require("../orbit-core/runtime/ids");
const { validLogin } = require("../orbit-core/runtime/login");
const { digest } = require("../orbit-core/markdown/markdown");
const { canEdit } = require("./permissions");
const { resolveAnchor, chosenHint, hintsCacheKey, commentTopic, normalized, lineAt, anchorHash } = require("./comment-anchor");
const { AnchorHints, makeHint } = require("./anchor-hints");
const { CommentThreads, err, safe, sameArr } = require("./comment-threads");
const { CommentWrites, HOUR, conflict, equal } = require("./comment-writes");
const { place } = require("./store-layout");
const { deviceIdOf } = require("./account-state");
const { whenWritten } = require("../orbit-core/collab/page-links");
const { createLogger } = require("./diagnostics");
const { discussionTopics, adminAccess, UNDO_MS } = require("../orbit-core/comments/comment-topics");

const agentIdentity = () => require("./agent-identity");
const origins = () => require("./comment-origin");
const anchorFollow = () => require("../orbit-core/collab/anchor-follow");

const DAY = 864e5;
const CONFIRM_MS = 5000;
const OFFSET_MAX = 1048576;
const CACHED_STATUSES = new Set(["attached", "detached", "ambiguous"]);
const DEVICE_RECORD = /^([a-z0-9-]{1,39})--([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/;
const LOC_FIELDS = ["status", "path", "documentHash", "from", "to", "line", "lastLine", "exact", "strong", "deleted", "quote", "at", "by", "via", "mode"];
const SERVICE_MAPS = [
  "bindings", "locations", "removedHints", "hintQueue", "hintWritten",
  "confirmations", "lastLines", "chosen", "lifecycleWrites", "pathTopics", "shownTexts", "fileTextCache", "misplaced",
];

const sameRecs = (a, b) => a.length === b.length && a.every((r, i) => r === b[i] || (r.id === b[i].id && sameArr(r.heads, b[i].heads)));
const lastChangeOf = (root, field) => Date.parse([...(root?.history || [])].reverse().find(e => Object.hasOwn(e?.patch || {}, field))?.at || "");
const hadAnchor = (root, revision) => (root.history || []).some(e => anchorIdentity(e?.patch?.anchor) === revision);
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
      locationsVersion: 0, queryEpoch: 0, locationCacheRead: null, locationCacheHandle: null,
    });
    for (const k of SERVICE_MAPS) this[k] = new Map();
    this.threadReader = new CommentThreads({ service: this, plugin });
    this.writes = new CommentWrites({ service: this, plugin, threadReader: this.threadReader });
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
    if (this.disposed || this.plugin.commentsService !== this || (api && this.plugin.api !== api) || (api ? api.getActor() : this.actor()) !== actor) throw err(msg, "CONFLICT");
  }
  docRoot(id, msg = "Select a document thread root.", code = "NOT_FOUND") {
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

  lifecycleStatus(path, record) {
    return safe(() => {
      const lc = this.plugin.lifecycle || this.plugin.api?.documentLifecycle;
      const st = typeof path === "string" && path && typeof lc?.status === "function" ? lc.status(path, record) : null;
      return st && typeof st.state === "string" ? st : null;
    });
  }

  boundAt(path) {
    const { moves } = this.plugin.api || {}, gone = safe(() => (moves.ready(path) ? moves.leftFrom(path).gone : null));
    return typeof gone === "string" ? { since: Date.now(), gone } : {};
  }

  pageOf(id, anchor = this.comment(id)?.values.anchor, sig = anchorIdentity(anchor)) {
    if (!anchor?.path) return null;
    const bound = this.bindings.get(id), root = this.comment(id), isBound = bound?.signature === sig && typeof bound.gone === "string";
    const written = isBound ? { since: bound.since, gone: bound.gone } : root && (root.values.anchor === anchor || anchorIdentity(root.values.anchor) === sig) ? whenWritten(root, "anchor") : null;
    const page = written && this.lifecycleStatus(isBound ? bound.path : anchor.path, written);
    if (!page || page.state === "unknown") return null;
    return page.state === "deleted" && this.app.vault.getAbstractFileByPath(page.path) ? { ...page, path: "" } : page;
  }

  documentDeleted(id, anchor = this.comment(id)?.values.anchor) {
    if (!anchor?.path) return null;
    const page = this.pageOf(id, anchor);
    if (page) return page.state === "deleted" ? { path: page.path, at: page.at ?? null, by: page.by || null, commit: page.commit || null } : null;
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
  bindingOf(id) { return this.bindings.get(id); }
  placementsFor(path) {
    const placed = new Set(), here = new Set(this.pathTopics.get(path) || []);
    for (const [p, ids] of this.pathTopics) if (p !== path) for (const id of ids) placed.add(id);
    return { placed, here };
  }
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
    const lookup = () => docLookup || this.buildDocLookup(), page = this.pageOf(id, anchor, sig), isStanding = ["live", "moved"].includes(page?.state);
    let doc;
    if (anchor.documentKey) {
      const matches = lookup().byKey.get(anchor.documentKey) || [];
      if (matches.length > 1) return { status: "ambiguous" };
      doc = matches[0];
    } else if (page) {
      doc = isStanding ? docs.get(page.path) : null;
      if (!doc) return { status: "detached" };
    } else if (binding) {
      const here = docs.get(binding.path);
      doc = here?.file === binding.file ? here : lookup().byFile.get(binding.file);
    } else {
      doc = docs.get(anchor.path) || docs.get(this.movedPath(anchor.path));
    }
    if (binding && doc?.file !== binding.file && !(doc && isStanding && doc.source.path === page.path)) {
      if (this.app.vault.getAbstractFileByPath(binding.file.path) === binding.file) return { status: "detached" };
      const path = this.movedPath(binding.path) || binding.path;
      if (!anchor.documentKey) doc = docs.get(path);
      if (doc?.source.path !== path) return { status: "detached" };
      if (path === binding.path && !anchor.documentKey && doc.source.documentHash !== binding.hash && !this.stayedAt(path)) return { status: "detached" };
    }
    if (doc && this.validDocument(doc)) {
      const { path, documentHash: hash } = doc.source, isKept = typeof binding?.gone === "string" && binding.path === path;
      this.bindings.set(id, { signature: sig, file: doc.file, path, hash, ...(isKept ? { since: binding.since, gone: binding.gone } : page || !this.comment(id) ? this.boundAt(path) : {}) });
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

  beginLifecycleWrite(id, owner) {
    this.lifecycleWrites.set(id, owner);
    return () => this.lifecycleWrites.delete(id);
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
    const cand = opts.range || this.writes.capturedRange(a);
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

  forgetLocations(keys) {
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
        const cold = !root && safe(() => this.journal.isCold?.("comment", id) === true, false);
        const hidden = !root && !cold ? safe(() => this.journal.hidden?.("comment", id) || null) : null;
        if (root ? conflict(root) : !cold && !hidden) continue;
        const rev = root?.values.anchor?.kind === "range" ? anchorIdentity(root.values.anchor) : "";
        const doc = rev && members ? this.locate(id, root.values.anchor).doc : null;
        if (doc && !this.hintPolicyCurrent(doc)) { recheckAt = 0; continue; }
        const chosen = doc ? chosenHint(this.hintsFor(root, doc, members), rev)?.at : undefined;
        const hiddenAt = Date.parse(hidden?.at || ""), undoable = Boolean(hidden) && !(hiddenAt + UNDO_MS < now);
        if (undoable && Number.isFinite(hiddenAt)) recheckAt = Math.min(recheckAt, hiddenAt + UNDO_MS + 1);
        const revAt = whenWritten(root, "anchor")?.since;
        const resAt = root?.values.resolved ? lastChangeOf(root, "resolved") : NaN;
        for (const h of hints) {
          if (h.source === "selected" && (cold || (h.anchorHash === rev && (!chosen || h.at >= chosen)))) continue;
          const own = h.writer === actor && h.device === device, at = Date.parse(h.at), isElsewhere = Boolean(root) && h.anchorHash !== rev;
          if (isElsewhere && !(at < revAt) && !hadAnchor(root, h.anchorHash)) continue;
          const before = m => own || (Number.isFinite(m) && Number.isFinite(at) && at < m);
          const aged = Number.isFinite(at) && now - at > 30 * DAY;
          const obsolete = root ? isElsewhere && (before(revAt) || aged) : Boolean(hidden) && !undoable && (before(hiddenAt) || aged);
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

  beginRangeChange(id) {
    clearTimeout(this.hintQueue.get(id)?.timer);
    this.hintQueue.delete(id);
    this.clearConfirmation(id);
    const choice = { pending: true };
    this.chosen.set(id, choice);
    return () => { choice.pending = false; };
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
    if (!await this.writeHint(hint, current)) return false;
    this.hintSaved(id);
    return true;
  }

  writeHint(hint, current) { return this.hints.write(hint, { current }); }

  hintSaved(id) {
    this.hintWritten.set(id, Date.now());
    this.schedule();
  }

  displayQuote(id) { return this.threadReader.displayQuote(id); }
  query(filters) { return this.threadReader.query(filters); }
  archived(kind, id) { return this.threadReader.archived(kind, id); }
  reactions(id) { return this.threadReader.reactions(id); }
  threadsRevision() { return this.threadReader.threadsRevision(); }
  heldIn(kind, id) { return this.threadReader.heldIn(kind, id); }
  threads(filters) { return this.threadReader.threads(filters); }
  pathThreads(path, options) { return this.threadReader.pathThreads(path, options); }
  thread(id) { return this.threadReader.thread(id); }
  select(input) { return this.threadReader.select(input); }

  revision(kind, id) { return this.writes.revision(kind, id); }
  canWrite(kind, id) { return this.writes.canWrite(kind, id); }
  capture(input) { return this.writes.capture(input); }
  mutate(id, patch, options) { return this.writes.mutate(id, patch, options); }
  add(input) { return this.writes.add(input); }
  edit(id, patch, options) { return this.writes.edit(id, patch, options); }
  resolve(id, resolved, options) { return this.writes.resolve(id, resolved, options); }
  remove(id, options) { return this.writes.remove(id, options); }
  pendingUndo(ids, now) { return this.writes.pendingUndo(ids, now); }
  undo(id) { return this.writes.undo(id); }
  reattach(id, anchor, options) { return this.writes.reattach(id, anchor, options); }
  changeRange(id, anchor, options) { return this.writes.changeRange(id, anchor, options); }
  canChangeRange(id) { return this.writes.canChangeRange(id); }
  react(id, value, options) { return this.writes.react(id, value, options); }
  post(input) { return this.writes.post(input); }
  reply(input) { return this.writes.reply(input); }
  setState(input) { return this.writes.setState(input); }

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

  attribution(r) { const v = r?.values; return Array.isArray(v?.authors) && v.authors.length && v.agent ? { authors: v.authors, agent: v.agent } : null; }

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
    this.writes.dispose();
    this.hints.dispose();
    const logger = this.logger;
    this.logger = null;
    safe(() => logger?.dispose?.());
  }
}

module.exports = { CommentsService, discussionTopics };
