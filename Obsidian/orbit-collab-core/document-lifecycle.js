"use strict";
// What became of a document: live, moved, moved into an archive, or deleted on the shared branch. Identity hosts one
// DocumentLifecycle next to PathMoves and serves it as api.documentLifecycle (version 1). Facts come from the shared
// Git history that PathMoves already reads (one `git log --raw` per head change, see git-history.js `changes`):
//
// - Git's renames (with a rename limit high enough for bulk commits) and identical files deleted and added again
//   (movesOf) are moves; a move whose target is in an archive is "archived".
// - A deletion that no move explains is "deleted", unless the page's `orbit_document_id` lives on in another page now
//   (then it moved there). A path added again after its deletion is "restored".
//
// The one fact that the commits alone do not give is also written as a small immutable record into the store's
// `documents` place (layout 2: collaboration/log/documents/<YYYY-MM>/<id>.json, layout 1: Agent/collaboration/documents/
// <id>.json): a page deleted on the shared branch whose `orbit_document_id` lives on in another page moved there
// (`moved`). The ID is a digest of [commit, event, path], so every device that reads the same commit writes the same
// bytes; an existing file is never rewritten. Only commits reachable from the upstream branch count: a file merely
// missing locally (mid-sync, a partial checkout) is never a deletion. Records hold paths, IDs, logins and times only.
//
// Builds before 0.1.0-dev.5 also wrote a record for every deletion, every restoration and every move of an identical
// file, one file per page, so a commit that deleted 3,000 pages left 3,000 files. Every device derives those facts from
// the same commits (every suite device reads Git), so this build no longer writes them. It still reads them, in the same
// format, and a build before it reads this build's `moved` records as it read its own: nothing about the format changed.
// A device that has not read Git yet shows what the records say until it has.
const { stableId, archivedPath, hiddenPath, safePath } = require("./markdown");
const { validLogin } = require("../orbit-core/runtime/login");
const { place, recordAt, currentLayout, monthFolder, inStore } = require("./store-layout");
const { movesOf } = require("./git-history");

const SCHEMA = 1, KEYS = ["schema", "id", "event", "path", "to", "documentId", "at", "by", "commit"];
const RECORDED = Object.freeze(["deleted", "restored", "moved"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const MAX_STEPS = 64, RECORD_BYTES = 8192, READ_BATCH = 32;
// Records start with the facts of 2026-10-28 (UTC), the first lifecycle round: older history stays derived from Git, so
// a first start does not make every device write the whole past (about 150 files in TeamHub) at once.
const RECORDS_SINCE = Date.parse("2026-10-28T00:00:00.000Z");
const page = path => typeof path === "string" && /\.md$/i.test(path) && !hiddenPath(path) && !inStore(path);

// The deterministic record ID of one fact.
const recordId = (commit, event, path) => stableId(JSON.stringify([commit, event, path]));
// A record's file text: the keys in contract order, two-space JSON and a final newline (byte-identical on every device).
function recordText(record) { return `${JSON.stringify(Object.fromEntries(KEYS.map(key => [key, record[key]])), null, 2)}\n`; }
// Validates a record read from `name` (its file name); returns the record or throws with the reason.
function validRecord(value, name = "") {
  const fail = reason => { throw new Error(reason); };
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== [...KEYS].sort().join(",")) fail("unexpected keys");
  if (value.schema !== SCHEMA) fail("unknown schema");
  if (!RECORDED.includes(value.event)) fail("unknown event");
  if (!safePath(value.path) || !/\.md$/i.test(value.path)) fail("invalid path");
  if (value.event === "moved" ? !safePath(value.to) || value.to === value.path : value.to !== "") fail("invalid target");
  if (value.documentId !== "" && !UUID.test(value.documentId)) fail("invalid document ID");
  if (typeof value.at !== "string" || !ISO.test(value.at) || !Number.isFinite(Date.parse(value.at))) fail("invalid time");
  if (value.by !== "" && !validLogin(value.by)) fail("invalid login");
  if (!SHA.test(value.commit || "")) fail("invalid commit");
  if (value.id !== recordId(value.commit, value.event, value.path)) fail("ID does not match the fact");
  if (name && name !== `${value.id}.json`) fail("file name does not match the ID");
  return value;
}
// A page's `orbit_document_id` from its front matter, or "".
function documentIdOf(text) {
  const front = /^﻿?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(String(text || ""));
  const match = front && /^orbit_document_id:[ \t]*["']?([0-9a-f-]{36})["']?[ \t]*$/m.exec(front[1]);
  return match && UUID.test(match[1]) ? match[1] : "";
}
// Lifecycle events from raw Git commits (git-history.js `changes`, oldest first) and their moves (`movesOf`):
// [{ event: created|moved|archived|deleted|restored, path, to, at, by, commit, blob }] in order. `before` is a Map of
// path -> last event of earlier ranges, so an incremental read tells a restoration from a creation.
function eventsOf(commits, moves, { before = new Map(), archived = path => archivedPath(path) } = {}) {
  const events = [], last = new Map(before), index = new Map(commits.map((commit, at) => [commit.sha, at]));
  // Inferred moves: the deletion they explain (by its path, at or before the add's commit) and the add (sha + path).
  const pending = new Map(), arriving = new Map();
  for (const move of moves) if (move.inferred) {
    pending.set(move.from, [...(pending.get(move.from) || []), index.get(move.sha) ?? -1]);
    arriving.set(`${move.sha}\0${move.to}`, move);
  }
  const push = (commit, event, path, extra = {}) => {
    const item = { event, path, to: "", at: commit.at, by: commit.login || "", commit: commit.sha, ...extra };
    events.push(item); last.set(path, item);
    return item;
  };
  commits.forEach((commit, position) => {
    for (const change of commit.changes) {
      if (change.status === "R") {
        if (!page(change.oldPath) && !page(change.path)) continue;
        push(commit, archived(change.path) && !archived(change.oldPath) ? "archived" : "moved", change.oldPath, { to: change.path, blob: change.oldBlob });
        if (!last.has(change.path) || ["deleted", "moved", "archived"].includes(last.get(change.path).event)) last.set(change.path, { event: "arrived" });
      } else if (change.status === "D") {
        if (!page(change.oldPath)) continue;
        // An inferred move explains this deletion: its event is written at the add.
        const later = (pending.get(change.oldPath) || []).findIndex(at => at >= position);
        if (later >= 0) { pending.get(change.oldPath).splice(later, 1); continue; }
        push(commit, "deleted", change.oldPath, { blob: change.oldBlob });
      } else if (change.status === "A") {
        const move = arriving.get(`${commit.sha}\0${change.path}`);
        if (move && page(move.from)) { push(commit, archived(change.path) && !archived(move.from) ? "archived" : "moved", move.from, { to: change.path, blob: change.newBlob, inferred: true }); continue; }
        if (!page(change.path)) continue;
        push(commit, last.get(change.path)?.event === "deleted" ? "restored" : "created", change.path, { blob: change.newBlob });
      }
    }
  });
  return { events, last };
}

class DocumentLifecycle {
  // options: { app, moves (a PathMoves), tracked(path) (in the watched scope, not excluded), documents() (the workspace's
  //   Map of path -> { documentKey }), canWrite() (store writes allowed now), ensureFolder(path), onChange(), onNotice(messages) }
  constructor({ app, moves = null, tracked = () => true, documents = () => new Map(), canWrite = () => false, ensureFolder = null, onChange = () => {}, onNotice = () => {} } = {}) {
    Object.assign(this, { app, moves, tracked, documentsOf: documents, canWrite, ensureFolder, onChange, onNotice });
    this.events = []; this.last = new Map(); this.byPath = new Map(); this.arrivals = new Map(); this.gitRead = false; this.seq = 0;
    this.records = new Map(); this.files = new Map(); this.problems = new Map(); this.written = new Set();
    this.shared = null; this.upstream = null; this.git = null; this.blobIds = new Map();
    this.signature = ""; this.cache = null; this.disposed = false; this.started = false;
    this.unwatch = moves?.watch?.((commits, info) => this.ingest(commits, info)) || null;
  }
  async start() {
    if (this.started || this.disposed) return;
    this.started = true;
    const vault = this.app?.vault;
    if (typeof vault?.on === "function") {
      const touched = (name, path, old) => {
        if (this.disposed) return;
        if ([path, old].some(item => typeof item === "string" && item.startsWith(`${place("documents")}/`))) { this.scheduleRecords(); return; }
        // A page that comes back, goes or moves changes its state at once (edits never do).
        if (name !== "modify" && [path, old].some(page)) this.scheduleChange();
      };
      this.refs = ["create", "delete", "rename", "modify"].map(name => vault.on(name, (file, old) => touched(name, file?.path, name === "rename" ? old : null)));
    }
    await this.loadRecords();
    void this.persist();
  }
  scheduleChange() {
    clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => { this.cache = null; this.changed(); }, 500);
  }
  // Writes the records that waited because the store was not writable (Identity calls it with its background refresh).
  retry() { if (this.blocked && !this.writing) void this.persist(); }
  // The store layout switched: records are read again from the new place.
  layoutSwitched() { this.records.clear(); this.files.clear(); this.problems.clear(); this.written.clear(); this.scheduleRecords(0); }
  exists(path) { try { return Boolean(this.app?.vault?.getAbstractFileByPath?.(path)); } catch { return false; } }
  isArchived(path) { return archivedPath(path, this.app); }

  // ---- Git facts ----------------------------------------------------------------------------------------------------
  ingest(commits, { full = false, head = null, git = null } = {}) {
    if (this.disposed) return;
    if (git) this.git = git;
    if (full) { this.events = []; this.last = new Map(); this.seq = 0; }
    const { events, last } = eventsOf(commits, movesOf(commits), { before: this.last, archived: path => this.isArchived(path) });
    for (const event of events) { event.seq = ++this.seq; this.events.push(event); }
    this.last = last; this.gitRead = true; this.head = head;
    this.reindex();
    void this.afterIngest(full);
  }
  reindex() {
    const source = this.gitRead ? this.events : this.recordEvents();
    this.byPath = new Map(); this.arrivals = new Map();
    for (const event of source) {
      this.byPath.set(event.path, [...(this.byPath.get(event.path) || []), event]);
      if (event.to) this.arrivals.set(event.to, [...(this.arrivals.get(event.to) || []), event]);
    }
    this.cache = null;
  }
  async afterIngest(full) {
    try {
      const git = this.git;
      if (!git) return;
      const upstream = typeof git.upstream === "function" ? await git.upstream() : null;
      if (!upstream) { this.shared = null; this.upstream = null; }
      else if (upstream !== this.upstream) {
        const incremental = !full && this.shared && this.upstream && await git.isAncestor(this.upstream, upstream);
        const reached = await git.reachable(incremental ? this.upstream : null, upstream);
        this.shared = incremental ? new Set([...this.shared, ...reached]) : reached;
        this.upstream = upstream;
      }
      await this.readDocumentIds();
    } catch { /* Facts stay as they are; the next head change retries. */ }
    this.changed();
    void this.persist();
  }
  // The deleted pages' orbit_document_id, read once per blob (at most 1 MiB each): it tells whether a page lives on.
  async readDocumentIds() {
    const wanted = [...new Set(this.events.filter(event => event.event === "deleted" && this.tracked(event.path))
      .map(event => event.blob).filter(blob => SHA.test(blob || "") && !this.blobIds.has(blob)))];
    for (let at = 0; at < wanted.length && !this.disposed; at += 200) {
      const results = await this.git.blobs(wanted.slice(at, at + 200));
      for (const blob of wanted.slice(at, at + 200)) this.blobIds.set(blob, documentIdOf(results.get(blob)?.text || ""));
    }
    if (wanted.length) this.cache = null;
  }
  documentIdFor(event) { return event.documentId || this.blobIds.get(event.blob) || ""; }

  // ---- Records ------------------------------------------------------------------------------------------------------
  scheduleRecords(delay = 1500) {
    if (this.disposed) return;
    clearTimeout(this.recordTimer);
    this.recordTimer = setTimeout(() => { void this.loadRecords().then(() => { if (!this.gitRead) { this.reindex(); this.changed(); } }).catch(() => {}); }, delay);
  }
  // The files of a store folder with their sizes where known: from Obsidian's index when it lists the folder (no disk
  // access, and no stat per file), else from the adapter.
  async folderFiles(folder) {
    const children = this.app?.vault?.getAbstractFileByPath?.(folder)?.children;
    if (Array.isArray(children)) return children.filter(child => !Array.isArray(child.children)).map(child => ({ path: child.path, size: child.stat?.size }));
    return (await this.app.vault.adapter.list(folder)).files.map(path => ({ path }));
  }
  // Reads new record files (records are immutable: a file read once is not read again unless it changed size), READ_BATCH
  // at a time.
  async loadRecords() {
    const adapter = this.app?.vault?.adapter, root = place("documents");
    if (this.disposed || typeof adapter?.list !== "function") return;
    let folders = [];
    try {
      if (!await adapter.exists(root)) { this.records.clear(); this.files.clear(); this.problems.clear(); this.notice(); return; }
      const top = await adapter.list(root);
      folders = currentLayout() === 2 ? top.folders.filter(folder => monthFolder(folder.split("/").at(-1))) : [root];
    } catch { return; }
    const seen = new Set(), fresh = [];
    for (const folder of folders) {
      let files = [];
      try { files = await this.folderFiles(folder); } catch { continue; }
      for (const file of files) {
        if (!/\.json$/.test(file.path.split("/").at(-1))) continue; // README.md and temporary files are not records.
        seen.add(file.path);
        if (!this.files.has(file.path) && !this.problems.has(file.path)) fresh.push(file);
      }
    }
    const read = async ({ path, size }) => {
      try {
        const bytes = Number.isFinite(size) ? size : (await adapter.stat?.(path))?.size;
        if (bytes > RECORD_BYTES) throw new Error("too large");
        const text = await adapter.read(path);
        if (text.length > RECORD_BYTES) throw new Error("too large");
        const record = validRecord(JSON.parse(text), path.split("/").at(-1));
        if (currentLayout() === 2 && recordAt("documents", record.id, record.at) !== path) throw new Error("filed under another month");
        this.files.set(path, record.id); this.records.set(record.id, record); this.written.add(record.id);
      } catch (error) { this.problems.set(path, error?.message || String(error)); }
    };
    for (let at = 0; at < fresh.length && !this.disposed; at += READ_BATCH) await Promise.all(fresh.slice(at, at + READ_BATCH).map(read));
    for (const path of [...this.files.keys()]) if (!seen.has(path)) { this.records.delete(this.files.get(path)); this.files.delete(path); }
    for (const path of [...this.problems.keys()]) if (!seen.has(path)) this.problems.delete(path);
    this.notice();
  }
  notice() { try { this.onNotice([...this.problems].map(([path, reason]) => ({ path, reason }))); } catch { /* Notices never break anything. */ } }
  // The records as events, oldest first (for devices that cannot read Git): a deletion and a move of one path in one
  // commit means the move (another device saw the page's ID live on).
  recordEvents() {
    const list = [...this.records.values()], moved = new Set(list.filter(record => record.event === "moved").map(record => `${record.commit}\0${record.path}`));
    return list.filter(record => !(record.event === "deleted" && moved.has(`${record.commit}\0${record.path}`)))
      .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
      .map((record, index) => ({ event: record.event === "moved" && this.isArchived(record.to) ? "archived" : record.event, path: record.path, to: record.to, at: Date.parse(record.at),
        by: record.by, commit: record.commit, documentId: record.documentId, seq: index + 1 }));
  }
  // The facts that this device should record now: from commits on the shared branch, for pages in scope, only the one
  // that the commits do not tell by themselves: a deleted page whose orbit_document_id lives on in another page moved
  // there. Plain deletions, restorations and moves of identical files are not recorded (see the top of this file), so a
  // commit that deletes thousands of pages writes nothing.
  pendingRecords() {
    if (!this.gitRead || !this.shared) return [];
    const out = [];
    for (const event of this.events) {
      if (event.event !== "deleted" || !this.shared.has(event.commit) || !this.tracked(event.path) || !(event.at >= RECORDS_SINCE)) continue;
      // The page's ID is part of the record's bytes: wait until it was read, so every device writes the same file.
      if (SHA.test(event.blob || "") && !this.blobIds.has(event.blob)) continue;
      const live = this.liveWithId(this.documentIdFor(event), event.path);
      if (!live) continue;
      const id = recordId(event.commit, "moved", event.path);
      if (this.written.has(id)) continue;
      out.push({ schema: SCHEMA, id, event: "moved", path: event.path, to: live, documentId: this.documentIdFor(event),
        at: new Date(event.at).toISOString(), by: validLogin(event.by) ? event.by : "", commit: event.commit });
    }
    return out;
  }
  async persist() {
    if (this.writing || this.disposed || !this.started) return;
    this.writing = true; this.blocked = false;
    try {
      const adapter = this.app.vault.adapter;
      for (const record of this.pendingRecords()) {
        if (this.disposed) break;
        if (!this.canWrite()) { this.blocked = true; break; }
        try { validRecord(record); } catch { this.written.add(record.id); continue; }
        const path = recordAt("documents", record.id, record.at);
        if (await adapter.exists(path)) { this.written.add(record.id); continue; } // Never rewrite: another device wrote it.
        await this.ensureFolder?.(path.slice(0, path.lastIndexOf("/")));
        if (this.disposed || !this.canWrite()) { this.blocked = true; break; }
        if (await adapter.exists(path)) { this.written.add(record.id); continue; }
        await adapter.write(path, recordText(record));
        this.written.add(record.id); this.records.set(record.id, record); this.files.set(path, record.id);
      }
    } catch { this.blocked = true; /* Written with the next retry. */ } finally { this.writing = false; }
  }

  // ---- Reading ------------------------------------------------------------------------------------------------------
  // The page that holds orbit_document_id `key` now (other than `except`), or "".
  liveWithId(key, except = "") {
    if (!key) return "";
    try {
      const documents = this.documentsOf();
      if (this.keyIndex?.source !== documents || this.keyIndex.size !== documents?.size) {
        const map = new Map();
        for (const [path, doc] of documents || []) if (doc?.documentKey) map.set(doc.documentKey, map.has(doc.documentKey) ? null : path);
        this.keyIndex = { source: documents, size: documents?.size, map };
      }
      const path = this.keyIndex.map.get(key);
      return path && path !== except && this.exists(path) && !this.isArchived(path) ? path : "";
    } catch { return ""; }
  }
  // The latest event of `path` after sequence `after`.
  latest(path, after = 0) { const list = this.byPath.get(path) || []; for (let i = list.length - 1; i >= 0; i--) if (list[i].seq > after) return list[i]; return null; }
  // Follows `path` through its recorded moves to its fate: { event, path, ... } (the event names the path it happened to)
  // or null when nothing is known.
  fate(path) {
    let current = path, after = 0;
    const seen = new Set();
    for (let step = 0; step < MAX_STEPS; step++) {
      const event = this.latest(current, after);
      if (!event) return step ? { event: "arrived", path: current } : null;
      if (event.event !== "moved" || seen.has(event.to)) return event;
      seen.add(current); current = event.to; after = event.seq;
      if (this.exists(current)) return { event: "arrived", path: current, via: event };
    }
    return null;
  }
  result(state, from, path, event = null) {
    return { state, path, from, at: Number.isFinite(event?.at) ? event.at : null, by: event?.by || null, commit: event?.commit || null };
  }
  // { state: live|moved|archived|deleted|unknown, path, from, at, by, commit } for the document that was at `path`.
  status(path) {
    const from = typeof path === "string" ? path : "";
    try {
      if (!from || this.disposed) return this.result("unknown", from, from);
      if (this.exists(from)) return this.result("live", from, from);
      const lastMove = target => { const into = this.arrivals.get(target) || []; return into[into.length - 1] || null; };
      let resolved = null;
      try { resolved = this.moves?.resolve?.(from) ?? null; } catch { resolved = null; }
      if (resolved && resolved !== from) {
        let info = null;
        try { const step = this.moves.history?.(resolved)?.at(-1); if (step) info = { at: step.at, by: step.login || "", commit: step.sha || null }; } catch { info = null; }
        return this.result(this.isArchived(resolved) ? "archived" : "moved", from, resolved, info || lastMove(resolved));
      }
      const fate = this.fate(from);
      if (!fate) return this.result("unknown", from, from);
      if (fate.event === "arrived") return this.exists(fate.path) ? this.result(this.isArchived(fate.path) ? "archived" : "moved", from, fate.path, fate.via || lastMove(fate.path)) : this.result("unknown", from, from);
      if (fate.event === "archived") return this.result("archived", from, fate.to, fate);
      if (fate.event === "deleted") {
        const live = this.liveWithId(this.documentIdFor(fate), fate.path);
        if (live) return this.result("moved", from, live, fate);
        return this.tracked(fate.path) ? this.result("deleted", from, fate.path, fate) : this.result("unknown", from, from);
      }
      // Created or restored by Git, yet gone here: a local deletion not committed yet, or a sync in progress.
      return this.result("unknown", from, from);
    } catch { return this.result("unknown", from, from); }
  }
  // Lifecycle entries of the document that is (or was last) at `path`, oldest first:
  // [{ event: created|moved|archived|deleted|restored, path, to?, at, by, commit }].
  history(path) {
    try {
      if (typeof path !== "string" || !path) return [];
      const state = this.status(path);
      let current = ["moved", "archived", "deleted"].includes(state.state) ? state.path : path, before = Infinity;
      const out = [], seen = new Set();
      for (let step = 0; step < MAX_STEPS && !seen.has(current); step++) {
        seen.add(current);
        const into = (this.arrivals.get(current) || []).filter(event => event.seq < before).at(-1) || null;
        const own = (this.byPath.get(current) || []).filter(event => event.seq < before && event.seq > (into?.seq ?? 0));
        out.push(...own.reverse());
        if (!into) break;
        out.push(into); before = into.seq; current = into.path;
      }
      return out.reverse().map(event => ({ event: event.event, path: event.path, ...(event.to ? { to: event.to } : {}), at: Number.isFinite(event.at) ? event.at : null, by: event.by || null, commit: event.commit || null }));
    } catch { return []; }
  }
  // Every path whose current state is "deleted": pages deleted where they were, and the earlier paths of pages that
  // moved and were deleted later.
  deletedPaths() {
    try {
      if (!this.cache) {
        const deleted = new Set(), queue = [];
        for (const [path, list] of this.byPath) if (list[list.length - 1]?.event === "deleted" && !this.exists(path) && this.status(path).state === "deleted") { deleted.add(path); queue.push(path); }
        for (let step = 0; queue.length && step < 100000; step++) {
          const target = queue.shift();
          for (const move of this.arrivals.get(target) || []) {
            if (deleted.has(move.path) || this.exists(move.path) || this.latest(move.path)?.seq !== move.seq) continue;
            if (this.status(move.path).state === "deleted") { deleted.add(move.path); queue.push(move.path); }
          }
        }
        this.cache = { deleted };
      }
      return [...this.cache.deleted];
    } catch { return []; }
  }
  changed() {
    if (this.disposed) return;
    this.cache = null;
    // New pages ("created") change no status; moves, deletions, restorations and records do.
    const facts = this.events.reduce((count, event) => count + (event.event === "created" ? 0 : 1), 0);
    const signature = JSON.stringify([this.deletedPaths().sort(), facts, this.records.size, this.blobIds.size]);
    if (signature === this.signature) return;
    this.signature = signature;
    try { this.onChange(); } catch { /* A listener never breaks the lifecycle. */ }
  }
  // Legacy `"deleted"` log files in log/documents/ (pre-0.1.0 builds wrote one JSON per deleted note); since 0.1.0
  // deletions are derived from Git history, so maintainer cleanup can prune those redundant record files cleanly.
  listDeletedRecordPaths() {
    const paths = [];
    for (const [path, id] of this.files) {
      const record = this.records.get(id);
      if (record && record.event === "deleted") paths.push(path);
    }
    return paths.sort();
  }
  async compactDeletedRecords() {
    if (this.disposed || !this.adapter?.remove) return [];
    const targets = this.listDeletedRecordPaths();
    if (!targets.length) return [];
    const removed = [], dirs = new Set();
    for (const path of targets) {
      const id = this.files.get(path);
      try {
        await this.adapter.remove(path);
        removed.push(path);
        this.files.delete(path);
        if (id) {
          // Only drop from records/written if no other file entry points to that same record id.
          let referenced = false;
          for (const otherId of this.files.values()) { if (otherId === id) { referenced = true; break; } }
          if (!referenced) { this.records.delete(id); this.written?.delete?.(id); }
        }
        const slash = path.lastIndexOf("/");
        if (slash > 0) dirs.add(path.slice(0, slash));
      } catch { /* Leave unreadable/locked files intact. */ }
    }
    for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
      try {
        const listing = await this.adapter.list?.(dir);
        if (listing && !listing.files?.length && !listing.folders?.length) await this.adapter.rmdir?.(dir, false);
      } catch { /* Ignore non-empty or unsupported rmdir. */ }
    }
    if (removed.length) this.changed();
    return removed;
  }
  dispose() {
    this.disposed = true; clearTimeout(this.recordTimer); clearTimeout(this.changeTimer); this.unwatch?.();
    for (const ref of this.refs || []) this.app?.vault?.offref?.(ref);
    this.events = []; this.byPath.clear(); this.arrivals.clear(); this.records.clear(); this.files.clear();
  }
}

module.exports = { DocumentLifecycle, eventsOf, recordId, recordText, validRecord, documentIdOf, SCHEMA };
