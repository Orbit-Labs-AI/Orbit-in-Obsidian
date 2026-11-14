"use strict";

const { validateFields } = require("../orbit-core/collab/core-constants");
const { newId } = require("../orbit-core/runtime/ids");
const { validLogin } = require("../orbit-core/runtime/login");
const { digest, archivedPath } = require("./markdown");
const { canEdit, assertCanEdit } = require("./permissions");
const { captureAnchor, resolveAnchor, validateAnchor, commentTopic, normalized, lineAt, anchorHash, canonical } = require("./comment-anchor");
const anchorHints = require("./anchor-hints");
const { AnchorHints, makeHint } = anchorHints;
const { quoteMarkdown } = require("./excerpt");
const { reactionSummary } = require("./comment-reactions");
const { place } = require("./store-layout");
const { deviceIdOf } = require("./account-state");
const { createLogger } = require("./diagnostics");
const topics = require("./comment-topics");
const { discussionTopics, recentDeletion, adminAccess, adminsOf, UNDO_MS } = topics;
const clone = value => JSON.parse(JSON.stringify(value));
const conflict = record => Object.keys(record?.conflicts || {}).length > 0;
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const heads = (actual, expected) => Array.isArray(expected) && equal([...(actual || [])].sort(), [...expected].sort());
const reviewedOptions = options => ({ ...options, ...Object.fromEntries(["expectedHeads", "expectedTopicHeads", "expectedParentHeads"].filter(key => Array.isArray(options[key])).map(key => [key, [...options[key]]])) });
// What a thread may still change while its document is deleted, detached or ambiguous: its state, never its words,
// replies or range (those need the located page).
const LIFECYCLE_FIELDS = Object.freeze(["resolved", "deleted"]);
// Position hints: an editor's mapped range is written ~2 s after it settles, at most once per thread every 10 s; a strong
// content match the owner's device saw on two refreshes is written too, re-checked after CONFIRM_MS, unless another
// device wrote a hint for the thread within QUIET_MS (its editor may have followed the text; that hint is on its way).
const HINT_DELAY = 2000, HINT_INTERVAL = 10000, CONFIRM_MS = 5000, QUIET_MS = 600000, DEVICE_KEY = "orbit-comments-device";
// A hint of a device that no device record names is removed only once it is this old: a device of a build before this
// rule writes under a random ID that no record names, and its fresh hints must stay.
const RETIRED_MS = 30 * 864e5, DAY = 864e5;
// Device records are `<login>--<device UUID>.json`; a hint names a device by the first 8 hex digits of that UUID.
const DEVICE_RECORD = /^([a-z0-9-]{1,39})--([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/;
const published = cached => { const { anchor, key, ...result } = cached; return clone(result); };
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
    && a.quote === b.quote && a.at === b.at && a.by === b.by;
}

// One journal; this service owns only disposable source bindings/resolution caches.
// A document topic UUID is its first comment ID, never a path-derived ID.
class CommentsService {
  constructor(plugin) {
    this.version = 1; this.plugin = plugin; this.app = plugin.app;
    this.bindings = new Map(); this.locations = new Map(); this.disposed = false;
    // Shared position hints (anchor-hints.js), queued hint writes, the owner's fuzzy results awaiting confirmation,
    // and the last line where each thread was attached (a detached thread opens there).
    this.hints = new AnchorHints(this.app, { onChange: () => this.schedule() });
    this.hintQueue = new Map(); this.hintWritten = new Map(); this.confirmations = new Map(); this.lastLines = new Map();
    // When this device last changed each thread's range by hand: hints queued before it are of the old passage.
    this.chosen = new Map();
    // Comment IDs whose state change (LIFECYCLE_FIELDS) is being written without a located document (journalSource).
    this.lifecycleWrites = new Map();
    // The threads each note holds (topicsOn), and a counter that moves whenever a thread's resolved place changes.
    this.pathTopics = new Map(); this.locationsVersion = 0;
  }
  get workspace() { return this.plugin.workspaceService; }
  get journal() { return this.plugin.journal; }
  // Comments and reactions listed once per journal revision: refreshes, margins, bubbles and reaction counts all read
  // this instead of copying the journal per thread or per row. Callers must not modify the records.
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
    // Changes only when a comment or a reaction changes (the journal revision also moves for tasks and decisions).
    const signature = [...comments, ...reactions].map(record => `${record.id}:${(record.heads || []).join(",")}`).join("|");
    return (this.listing = { revision, signature, comments, reactions, records, reactionsOf, roots });
  }
  // Reads a note through Obsidian's cache (the vault's own copy of the file while it is unchanged on disk).
  read(file) { const vault = this.app.vault; return typeof vault.cachedRead === "function" ? vault.cachedRead(file) : vault.read(file); }
  log() { return (this.logger ||= createLogger(this.app, { plugin: "orbit-comments" })); }
  // Orbit Comments registers this service with Identity, which can replace it while the host stays loaded:
  // start once, never after dispose, and release the listeners on dispose (the host also drops them on unload).
  start() {
    if (this.started || this.disposed) return;
    this.started = true;
    // Moves (Identity's PathMoves) let threads of a renamed or moved note find it again, also after a reload.
    this.refs = ["orbit-workspace:changed", "orbit-collab:changed", "orbit-identity:changed", "orbit-moves:changed", "orbit-identity:lifecycle"].map(event => this.app.workspace.on(event, () => this.schedule()));
    // Hints arrive from other members through Git as file changes in their own folder.
    const vault = this.app.vault;
    if (typeof vault?.on === "function") {
      this.fileRefs = [
        vault.on("create", file => this.hints.changed(file?.path)), vault.on("modify", file => this.hints.changed(file?.path)),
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
    clearTimeout(this.timer); this.timer = setTimeout(() => { void this.refresh().catch(() => {}); }, 150);
  }
  // Identity's document moves (path-moves.js): where the note a thread was captured in lives now, or null.
  // A page that Git's moves do not reach but the document lifecycle does (a page whose orbit_document_id lives on at
  // another path) is followed too.
  movedPath(path) {
    try {
      const moves = this.plugin.moves || this.plugin.api?.moves; const found = typeof moves?.resolve === "function" ? moves.resolve(path) : null;
      if (typeof found === "string" && found) return found;
      const status = this.lifecycleStatus(path);
      return status?.state === "moved" && typeof status.path === "string" && status.path !== path ? status.path : null;
    } catch { return null; }
  }
  // Identity's document lifecycle (document-lifecycle.js): { state, path, from, at, by, commit } or null without one.
  lifecycleStatus(path) {
    try {
      const lifecycle = this.plugin.lifecycle || this.plugin.api?.documentLifecycle;
      const status = typeof path === "string" && path && typeof lifecycle?.status === "function" ? lifecycle.status(path) : null;
      return status && typeof status.state === "string" ? status : null;
    } catch { return null; }
  }
  // The deletion of a detached thread's document: { path, at, by, commit } when the page it was bound to (or captured
  // in) was deleted on the shared branch and no move explains it, else null.
  documentDeleted(id, anchor = this.journal.get("comment", id)?.values.anchor) {
    if (!anchor?.path) return null;
    for (const path of [...new Set([this.bindings.get(id)?.path, anchor.path].filter(Boolean))]) {
      const status = this.lifecycleStatus(path);
      if (status?.state === "deleted") return { path: status.path || path, at: status.at ?? null, by: status.by || null, commit: status.commit || null };
    }
    return null;
  }
  // The service's facts about one note ({ path, documentHash, documentKey }), or null: documents() for a single path.
  document(path) {
    const doc = typeof path === "string" && this.healthy() ? this.workspace.documents.get(path) : null;
    return doc && this.validDocument(doc) ? { path: doc.source.path, documentHash: doc.source.documentHash, documentKey: doc.documentKey } : null;
  }
  // The document threads the last refresh bound to note `path` (attached, lost or still being checked).
  topicsOn(path) { return [...(this.pathTopics.get(path) || [])]; }
  healthy() { return !this.disposed && !this.plugin.disposed && !this.workspace.scopeError && !this.workspace.diagnostics.length && !this.journal.errors().length && this.plugin.settingsTrusted !== false; }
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
      // A rename that Obsidian saw as a new file (a Git pull) is followed only along a proven move away from the bound
      // path; identity never transfers to a replacement, even when the path is reused.
      const moved = binding.path ? this.movedPath(binding.path) : null, next = moved && moved !== binding.path ? this.workspace.documents.get(moved) : null;
      if (next && this.validDocument(next)) { this.bindings.set(id, { signature, file: next.file, path: next.source.path }); return { status: "located", doc: next }; }
      return { status: "detached" };
    } else {
      // After a reload or on another device, the page at the captured path keeps its threads through later edits; a page
      // that was renamed or moved since (Git rename detection or this session's renames, folders included) is followed
      // to where it lives now. This binds the page only: the passage is then found by resolveAnchor.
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
  // The topic the journal checks a document comment write against: the located page, or, only while this service writes
  // a state change (LIFECYCLE_FIELDS) of a thread whose page is gone, the thread itself, editable by its owner (and
  // admins). Every other journal check stays.
  journalSource(values, id) {
    const doc = this.sourceFor(values, id);
    if (doc) return doc;
    const owner = this.lifecycleWrites.get(id);
    return owner ? { id: values.documentId, values: { owner, permission: "owner" }, conflicts: {} } : null;
  }
  location(id) {
    // While Identity reports a passing problem (a scan diagnostic, a merge in progress) the last answer stands, so margins
    // and underlines do not vanish and come back.
    if (!this.healthy()) { const cached = this.locations.get(id); return cached ? published(cached) : { status: "detached" }; }
    const root = this.journal.get("comment", id);
    const found = this.locate(id, root?.values.anchor);
    if (!found.doc) {
      // A thread whose page was deleted (not moved) says so, with when and by whom.
      const deleted = found.status === "detached" && this.healthy() ? this.documentDeleted(id, root?.values.anchor) : null;
      return deleted ? { status: "deleted", path: deleted.path, at: deleted.at, by: deleted.by } : { status: found.status };
    }
    const cached = this.locations.get(id);
    if (!cached || cached.documentHash !== found.doc.source.documentHash || cached.path !== found.doc.source.path || cached.anchor !== anchorSignature(root.values.anchor)) return { status: "pending", path: found.doc.source.path };
    return published(cached);
  }
  // Valid hints for a thread on its located document: for the same document identity, written by a member who may
  // edit the document. resolveAnchor drops hints of another anchor revision (`anchorHash`).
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
  // This device's ID in hint file names: hint files are per device, so two devices of one member never write the same
  // file. It is the first 8 hex digits of Identity's device ID, so the device records (`<store>/state/devices/`) name it
  // and any device can tell a retired device's hints (cleanHints). A random ID that an earlier build kept stays known as
  // `formerDevice` until this device's own hint files moved to the new name. Without Identity's ID: a random local one.
  deviceId() {
    if (this.device) return this.device;
    let stored = "";
    try { stored = String(this.app.loadLocalStorage?.(DEVICE_KEY) || ""); } catch { stored = ""; }
    if (!/^[0-9a-f]{8}$/.test(stored)) stored = "";
    const identity = deviceIdOf(this.app), id = identity ? identity.replace(/-/g, "").slice(0, 8) : stored || newId().replace(/-/g, "").slice(0, 8);
    if (stored && stored !== id) this.formerDevice = stored;
    if (stored !== id) { try { this.app.saveLocalStorage?.(DEVICE_KEY, id); } catch { /* This session keeps it. */ } }
    return (this.device = id);
  }
  // Whether this member may record where a thread's passage is (members who may edit its document).
  canHint(topicId) {
    const root = this.journal.get("comment", topicId), doc = root ? this.locate(topicId, root.values.anchor).doc : null;
    return Boolean(doc && this.healthy() && canEdit(doc, this.plugin.getActor?.()));
  }
  async refresh({ scan = false } = {}) {
    if (scan) await this.workspace.scan();
    if (this.running) { this.pending = true; return this.running; }
    this.running = (async () => {
      do {
        this.pending = false;
        // A passing problem keeps the last places (location() answers from them) until Identity is healthy again.
        if (!this.healthy()) return;
        // A thread is resolved again only when its note's text, its anchor, its hints or the roster changed; each note
        // that needs it is read and hashed once per refresh, whatever its number of threads.
        const { roots } = this.index();
        const memberList = this.plugin.getMembers?.() || [];
        const members = memberList.map(member => member?.id).join(",");
        const memberSet = memberList.length ? new Set(memberList.map(member => member?.id)) : null;
        const docLookup = this.buildDocLookup();
        const started = Date.now();
        const next = new Map(), texts = new Map(), paths = new Map();
        let read = 0;
        for (const root of roots) {
          if (this.disposed) return;
          const found = this.locate(root.id, root.values.anchor, docLookup);
          if (!found.doc) continue;
          const doc = found.doc, path = doc.source.path, hash = doc.source.documentHash, anchor = root.values.anchor;
          if (paths.has(path)) paths.get(path).push(root.id); else paths.set(path, [root.id]);
          const key = `${this.hints.revision(root.id)}:${members}`, anchorText = anchorSignature(anchor), cached = this.locations.get(root.id);
          if (cached && cached.documentHash === hash && cached.path === path && cached.anchor === anchorText && cached.key === key) {
            next.set(root.id, cached);
            if (this.confirmations.has(root.id)) this.confirm(root, cached, doc, hash, memberSet);
            continue;
          }
          if (!texts.has(doc.file)) {
            let raw = await this.read(doc.file);
            let actualHash = digest(raw);
            // The cache may lag a write by a moment: the disk decides.
            if (actualHash !== hash) {
              raw = await this.app.vault.read(doc.file);
              actualHash = digest(raw);
            }
            read++; texts.set(doc.file, { raw, norm: normalized(raw), hash: actualHash });
          }
          const { raw, norm, hash: actual } = texts.get(doc.file);
          if (!this.healthy() || !this.validDocument(doc) || actual !== doc.source.documentHash) continue;
          const hints = this.hintsFor(root, doc, memberSet);
          const result = resolveAnchor(anchor, raw, hints);
          if (result.status === "attached") this.lastLines.set(root.id, result.line);
          // A thread that lost its passage opens where it was last seen, else where its anchor once started.
          else result.lastLine = this.lastLines.get(root.id) ?? lineAt(norm, anchor.from);
          this.confirm(root, result, doc, actual, memberSet, hints);
          next.set(root.id, { ...result, path, documentHash: actual, anchor: anchorText, key });
        }
        if (this.disposed) return;
        let changed = next.size !== this.locations.size;
        for (const [id, entry] of next) {
          if (changed) break;
          const old = this.locations.get(id);
          changed = !old || !samePublishedLocation(old, entry);
        }
        this.locations = next; this.pathTopics = paths;
        // Per-thread state of threads that are gone.
        for (const id of [...this.confirmations.keys()]) if (!next.has(id)) this.clearConfirmation(id);
        for (const map of [this.lastLines, this.hintWritten, this.chosen]) for (const id of [...map.keys()]) if (!next.has(id)) map.delete(id);
        if (read > 0) { const ms = Date.now() - started; if (ms >= 250) this.log().perf("comments.refresh", ms, { threads: roots.length, read }); }
        if (changed) { this.locationsVersion++; this.app.workspace.trigger("orbit-comments:changed"); }
        void this.cleanHints().catch(error => this.log().error("comments.hints-clean-failed", error));
      } while (this.pending && !this.disposed);
    })().finally(() => { this.running = null; });
    return this.running;
  }
  // Which hint files may go. Any online device removes: hints whose thread is gone (deleted or purged, once its undo
  // window closed), was reattached since (another anchor revision) or is not a range; hints older than the thread's newest
  // hand-chosen ("selected") hint; hints of resolved threads and of packed threads (found without loading the pack); and
  // hints older than RETIRED_MS of a device that no device record names. File removals coalesce into one refresh.
  async cleanHints() {
    const actor = this.plugin.getActor?.(), device = this.deviceId();
    if (this.cleaning || this.disposed || !this.healthy() || !validLogin(actor)) return;
    this.cleaning = true;
    let removed = false;
    try {
      if (this.formerDevice) await this.adoptHints(actor, device);
      const { records } = this.index(), known = this.knownDevices(), now = Date.now();
      for (const [topicId, files] of [...this.hints.byTopic]) {
        const hints = [...files.values()], root = records.get(topicId) || null;
        // A packed thread is recognised from the pack index; it is never loaded for this check.
        let cold = false, hidden = null;
        if (!root) { try { cold = this.journal.isCold?.("comment", topicId) === true; } catch { cold = false; } }
        if (!root && !cold) { try { hidden = this.journal.hidden?.("comment", topicId) || null; } catch { hidden = null; } }
        const revision = root?.values.anchor?.kind === "range" ? anchorHash(root.values.anchor) : "";
        const chosen = hints.filter(hint => hint.source === "selected" && hint.anchorHash === revision).map(hint => hint.at).sort().at(-1);
        // A thread deleted a moment ago may still come back with Undo: its hint stays until the undo window ends (a later
        // restore finds the passage from its anchor).
        const undoable = Boolean(hidden) && !(Date.parse(hidden.at || "") + UNDO_MS < now);
        for (const hint of hints) {
          const obsolete = root ? !revision || revision !== hint.anchorHash : !cold && !undoable;
          const settled = cold || Boolean(root?.values.resolved) || (chosen !== undefined && hint.anchorHash === revision && hint.at < chosen);
          const retired = Boolean(known) && !known.has(`${hint.writer}\0${hint.device}`) && now - Date.parse(hint.at) > RETIRED_MS;
          if ((obsolete || settled || retired) && !this.disposed) {
            if (await this.hints.remove(topicId, hint.writer, hint.device, { notify: false })) removed = true;
          }
        }
      }
      if (removed && !this.disposed) this.schedule();
    } finally { this.cleaning = false; }
  }
  // The devices the device records name (`login\0device`), or null while there are none to go by.
  knownDevices() {
    let children = [];
    try { children = this.app.vault.getAbstractFileByPath?.(place("devices"))?.children || []; } catch { children = []; }
    const known = new Set();
    for (const child of Array.isArray(children) ? children : []) { const match = DEVICE_RECORD.exec(child?.name || ""); if (match) known.add(`${match[1]}\0${match[2]}`); }
    return known.size ? known : null;
  }
  // This device's hint files written under the ID of an earlier build move to its current ID, unchanged otherwise (a
  // hand-chosen range keeps its time and so its rank).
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
  // A hint time after every hint of the thread this device has, so a device whose clock is behind still ranks its newer
  // choice above older ones (never more than a day ahead of this clock, the limit every reader accepts).
  stampAfter(topicId, now = Date.now()) {
    const newest = Math.max(0, ...this.hints.get(topicId).map(hint => Date.parse(hint.at)).filter(Number.isFinite));
    return new Date(Math.min(Math.max(now, newest + 1), now + DAY)).toISOString();
  }
  // The owner's device persists a passage that was found again by content once two refreshes agree on it, so drift
  // never accumulates on top of an old anchor. Only strong matches (both contexts, or a well-anchored quote) of unresolved
  // threads count, and never while another device's hint is fresh: an editor that followed the text knows better.
  confirm(root, result, doc, hash, memberSet = null, precomputedHints = null) {
    const device = this.deviceId(), rawHints = this.hints.get(root.id);
    const recent = rawHints.length > 0 && rawHints.some(hint => hint.device !== device && Date.now() - Date.parse(hint.at) < QUIET_MS);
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
  // A place the stored bases find again on their own: one of them quotes exactly this text (it only moved), so recording
  // it adds nothing.
  reproducible(root, doc, result, hints = this.hintsFor(root, doc)) {
    return result.status === "attached" && (result.exact || [root.values.anchor, ...hints].some(basis => basis.quote === result.quote));
  }
  // This device's editor followed a thread's passage through the member's own edits: `from`..`to` are offsets in the
  // LF-normalized, BOM-free text whose raw hash is `documentHash` (the saved file). Writes a hint unless the stored bases
  // already resolve there (exactly or by content) or the thread is resolved.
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
    const wait = Math.max(delay, (this.hintWritten.get(topicId) || 0) + HINT_INTERVAL - Date.now());
    // A queued editor mapping is never replaced by a confirmation.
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
    // The text moved on since: a newer mapping follows.
    if (this.disposed || digest(raw) !== target.documentHash) return false;
    const device = this.deviceId(), revision = anchorHash(root.values.anchor);
    const own = this.hints.get(topicId).find(item => item.writer === actor && item.device === device && item.anchorHash === revision);
    // Where the stored bases find this very place without this device's hint, the hint adds nothing: it is removed rather
    // than rewritten (one file fewer for the team), or nothing is written.
    const others = this.hintsFor(root, doc).filter(item => item !== own), current = resolveAnchor(root.values.anchor, raw, others);
    if (current.from === target.from && current.to === target.to && this.reproducible(root, doc, current, others)) {
      if (own) { await this.hints.remove(topicId, actor, device); this.schedule(); }
      return false;
    }
    // A range this device chose by hand stays "selected" while its editor follows it, so the choice keeps retiring the
    // older hints of other devices (see resolveAnchor).
    const source = own?.source === "selected" ? "selected" : target.source === "confirmed" ? "confirmed" : "mapped";
    let hint = makeHint({ topicId, writer: actor, device, source, anchor: root.values.anchor, at: this.stampAfter(topicId),
      path: doc.source.path, documentKey: doc.documentKey || "", raw, from: target.from, to: target.to });
    if (!hint) return false;
    // Only the offsets were confirmed again (the same passage, context and source): the hint keeps its time, so its rank
    // stays and no device sees a newer choice.
    if (own && ["source", "quote", "prefix", "suffix", "path", "documentKey"].every(key => own[key] === hint[key])) {
      if (own.from === hint.from && own.to === hint.to && own.textHash === hint.textHash) return false;
      hint = { ...hint, at: own.at };
    }
    await this.hints.write(hint);
    this.hintWritten.set(topicId, Date.now()); this.schedule();
    return true;
  }
  // Display Markdown of a document thread's current passage (excerpt.quoteMarkdown: inline code, math and links are
  // never cut, later lines dedented); the stored quote when the passage is not attached.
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
  // Posts, margins and bubbles. Comments come from the shared index; tasks and decisions are listed only when some
  // comment is about one.
  /** Deletion receipt hiding a topic root or decision, if any. */
  topicHidden(kind, id) {
    try {
      const entity = kind === "document" ? "comment" : kind;
      return this.journal.hidden?.(entity, id) || null;
    } catch { return null; }
  }
  query(filters = {}) {
    const api = this.plugin.api;
    if (!api || this.disposed) return [];
    const { comments } = this.index(), about = new Set(comments.map(record => commentTopic(record.values).kind));
    return discussionTopics({ tasks: about.has("task") ? api.list("task") : [], decisions: about.has("decision") ? api.list("decision") : [], comments, actor: api.getActor(), members: api.getMembers(),
      location: id => this.location(id), archived: (kind, id) => this.archived(kind, id), hidden: (kind, id) => this.topicHidden(kind, id), admins: adminsOf(api) }, filters);
  }
  // The actor's admin role for views: { admin, ready, waiting } (adminAccess).
  admin() { return adminAccess(this.plugin.api); }
  // A thread whose source moved into an archive (or Obsidian's Excluded files), or whose page was deleted on the shared
  // branch, is not surfaced in Posts, the Comments sidebar or reminders; its journal events stay untouched, and a
  // restored page brings it back. Only paths are compared; archived files are never read.
  archived(kind, id) {
    if (kind === "task") return Boolean(this.workspace.archivedIds?.has(id)) && !this.plugin.api?.get("task", id);
    if (kind === "decision") return !this.plugin.api?.get("decision", id) && Boolean(this.topicHidden("decision", id));
    if (kind !== "document") return false;
    const root = this.journal.get("comment", id), anchor = root?.values.anchor;
    if (!root) return Boolean(this.topicHidden("document", id));
    if (!anchor?.path || this.locate(id, anchor).status !== "detached") return false;
    const bound = this.bindings.get(id)?.file, moved = this.movedPath(anchor.path);
    return archivedPath(anchor.path, this.app) || Boolean(moved && archivedPath(moved, this.app)) || Boolean(bound && archivedPath(bound.path, this.app)) || Boolean(this.workspace.movedToArchive?.(anchor.path))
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
  async capture({ path, expectedHash, from = 0, to = 0 }) {
    const actor = this.plugin.getActor(), doc = this.workspace.documents.get(path);
    if (!doc || !this.healthy() || doc.source.documentHash !== expectedHash) throw new Error("Save and reindex the document before capturing a comment.");
    await this.verify(doc, actor, expectedHash);
    const raw = await this.app.vault.read(doc.file);
    this.workspace.assertSourceEditor(doc, doc.file, actor);
    if (digest(raw) !== expectedHash) throw new Error("Source changed before capturing the comment.");
    return captureAnchor(path, raw, { from, to, documentKey: doc.documentKey });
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
    // An admin may change another member's comment in everything but its words (the journal writes it in the owner's
    // name with an admin receipt).
    if (previous && previous.values.owner !== actor && !(!Object.hasOwn(patch, "text") && adminAccess(this.plugin.api, actor).admin)) throw new Error("Only the comment owner can edit it.");
    if (previous && ["taskId", "decisionId", "documentId", "parentId"].some(field => Object.hasOwn(patch, field) && patch[field] !== (previous.values[field] || ""))) throw new Error("Comment topic and parent are immutable.");
    const values = { ...previous?.values, ...clone(patch) };
    const doc = this.sourceFor(values, id);
    if (!doc) {
      // Resolve, reopen, delete and restore need no page: a thread whose page was deleted or lost stays manageable.
      if (previous && Object.keys(patch).length && Object.keys(patch).every(field => LIFECYCLE_FIELDS.includes(field))) return this.mutateDetached(id, patch, options, previous, actor);
      throw new Error("Document identity is detached or ambiguous. Explicitly reattach it before writing.");
    }
    const raw = await this.verify(doc, actor, options.expectedSourceHash);
    if (patch.anchor) {
      validateAnchor(patch.anchor);
      const expected = captureAnchor(doc.source.path, raw, { from: patch.anchor.from, to: patch.anchor.to, documentKey: doc.documentKey });
      if (!equal(expected, patch.anchor)) throw new Error("The captured document anchor changed. Capture it again.");
    }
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
    await check();
    const result = await this.plugin.withJournal(() => this.journal.mutate("comment", id, patch, { ...options, beforeWrite: check }));
    this.schedule(); return result;
  }
  // A state change (resolve, reopen, soft delete, restore) of a document thread whose page is deleted, detached or
  // ambiguous: the thread's owner or an admin, with the journal's revision checks, and without the page's source hash.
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
    return this.plugin.mutate("comment", id, { taskId: topicKind === "task" ? topicId : "", decisionId: topicKind === "decision" ? topicId : "", parentId, text, deleted: false }, { expectedHeads: [], beforeWrite });
  }
  async edit(id, patch, options) {
    if (!patch || Object.keys(patch).some(key => !["text", "deleted"].includes(key))) throw new Error("Comment edits support text and deleted only.");
    const record = this.journal.get("comment", id);
    if (!record || !Array.isArray(options?.expectedHeads)) throw new Error("Query the comment and provide expectedHeads.");
    // Admins delete and restore others' comments but never change their words.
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
    return this.plugin.mutate("comment", id, patch, { ...options, beforeWrite });
  }
  async resolve(id, resolved, options) {
    const record = this.journal.get("comment", id);
    if (!record || record.values.parentId || typeof resolved !== "boolean" || !Array.isArray(options?.expectedHeads)) throw new Error("Resolve a root comment with explicit expectedHeads.");
    // Another member's root: only an admin.
    const actor = this.plugin.api?.getActor?.();
    if (record.values.owner !== actor && !adminAccess(this.plugin.api, actor).admin) throw new Error("Only the comment owner can resolve it.");
    return this.update(id, { resolved }, options);
  }
  // Full deletion of the actor's own comment (an admin's: anyone's) through Identity: a deletion receipt hides it from every view with its
  // replies (a document root takes the whole thread) and their reactions. The events stay in the vault and Git, so
  // `undo(id)` or an agent can restore them. Bindings and resolved locations of hidden roots are dropped at once, so
  // margins and underlines update without waiting for the next refresh.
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
  // The newest of the actor's deletions among `ids` that is still undoable in place ({ id, mode, until, receipt? }),
  // or null. Views that list threads keep a vanished thread on screen while it returns a value.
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
  // Undoes the actor's own deletion of comment `id` (an admin: anyone's): removes the deletion receipt that hides it
  // (its events return), or clears the soft delete with the reviewed comment and topic revisions.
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
  // The re-select tool (R7): thread `id`'s passage becomes `anchor`, a range captured in the thread's current document
  // (capture()). The root's owner, or an admin, moves the journal anchor, which every build follows and which retires the
  // old anchor's position hints; any other member who may edit the document writes a "selected" position hint, which
  // outranks every older basis on every device and reload (builds before Comments 0.0.3 ignore it). Neither creates an
  // activity row or notification: Notify announces comment events only for new comments and new mentions.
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
    // A queued position hint of the old range must never land after the choice (also one queued while this runs).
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
  // Whether the actor may change thread `id`'s range: a range thread on a located note the actor may edit.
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
  // Opens comment `id` where it lives (the suite's navigation matrix): a document thread's passage with its margin card
  // (Orbit Comments reveal), a task's details dialog (Board) or a decision's details (Decisions), with that comment
  // scrolled into view. `source: true` opens only the document at the thread's line (or a task's source line).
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
    // Detached/ambiguous ranges open only the proven document, at the line where the passage was last seen.
    const leaf = this.app.workspace.getLeavesOfType?.("markdown").find(leaf => leaf.view.file === doc.file) || this.app.workspace.getLeaf("tab");
    return leaf.openFile(doc.file, { eState: { line: location.status === "attached" ? location.line : location.lastLine || 0 } });
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true; clearTimeout(this.timer);
    for (const ref of this.refs || []) this.app.workspace.offref?.(ref);
    for (const ref of this.fileRefs || []) this.app.vault.offref?.(ref);
    for (const { timer } of this.hintQueue.values()) clearTimeout(timer);
    for (const { timer } of this.confirmations.values()) if (timer) clearTimeout(timer);
    this.hintQueue.clear(); this.confirmations.clear(); this.hints.dispose();
    this.bindings.clear(); this.locations.clear();
  }
}

// The topic helpers live in comment-topics.js; they stay exported here for existing callers.
module.exports = { CommentsService, ...topics };
Object.defineProperty(module.exports, "HINTS_ROOT", { get: () => anchorHints.HINTS_ROOT, enumerable: true });
