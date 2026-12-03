"use strict";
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
const EVENT_CODES = Object.freeze(["created", "moved", "archived", "deleted", "restored"]);
const EVENT_INFERRED = 1;
const TRACKED_MEMO_MS = 600000;
const DOCUMENT_ID_READ_MAX_BYTES = 65536;
const RECORDS_SINCE = Date.parse("2026-10-28T00:00:00.000Z");
const page = path => typeof path === "string" && /\.md$/i.test(path) && !hiddenPath(path) && !inStore(path);
const nfc = path => (typeof path === "string" ? path.normalize("NFC") : path);

const recordId = (commit, event, path) => stableId(JSON.stringify([commit, event, path]));
function recordText(record) { return `${JSON.stringify(Object.fromEntries(KEYS.map(key => [key, record[key]])), null, 2)}\n`; }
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
function documentIdOf(text) {
  const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(String(text || ""));
  const match = front && /^orbit_document_id:[ \t]*["']?([0-9a-f-]{36})["']?[ \t]*$/m.exec(front[1]);
  return match && UUID.test(match[1]) ? match[1] : "";
}
function eventsOf(commits, moves, { before = new Map(), archived = path => archivedPath(path) } = {}) {
  const events = [], last = new Map(before), index = new Map(commits.map((commit, at) => [commit.sha, at]));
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
  constructor({ app, moves = null, tracked = () => true, documents = () => new Map(), canWrite = () => false, ensureFolder = null, onChange = () => {}, onNotice = () => {} } = {}) {
    Object.assign(this, { app, moves, tracked, documentsOf: documents, canWrite, ensureFolder, onChange, onNotice });
    this.events = []; this.last = new Map(); this.byPath = new Map(); this.arrivals = new Map(); this.gitRead = false; this.seq = 0;
    this.records = new Map(); this.files = new Map(); this.problems = new Map(); this.written = new Set();
    this.upstream = null; this.git = null; this.blobIds = new Map();
    this.signature = ""; this.cache = null; this.disposed = false; this.started = false;
    this.deletions = []; this.factCount = 0; this.trackedMemo = new Map();
    this.unwatch = moves?.watch?.({
      key: "lifecycle",
      ingest: (commits, info) => this.ingest(commits, info),
      snapshot: encoder => this.indexPart(encoder),
      restore: (part, decoder) => this.restorePart(part, decoder),
    }) || null;
  }
  async start() {
    if (this.started || this.disposed) return;
    this.started = true;
    const vault = this.app?.vault;
    if (typeof vault?.on === "function") {
      const touched = (name, path, old, folder) => {
        if (this.disposed) return;
        if (folder || [path, old].includes(place("scope"))) this.trackedMemo.clear();
        if ([path, old].some(item => typeof item === "string" && item.startsWith(`${place("documents")}/`))) { this.scheduleRecords(); return; }
        if (name !== "modify" && [path, old].some(page)) this.scheduleChange();
      };
      this.refs = ["create", "delete", "rename", "modify"].map(name => vault.on(name, (file, old) => touched(name, file?.path, name === "rename" ? old : null, Array.isArray(file?.children))));
    }
    if (typeof this.app?.workspace?.on === "function") this.scopeRef = this.app.workspace.on("orbit-reviews:changed", () => this.trackedMemo.clear());
    await this.loadRecords();
    void this.persist();
  }
  scheduleChange() {
    clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => { this.cache = null; this.changed(); }, 500);
  }
  retry() { if (this.blocked && !this.writing) void this.persist(); }
  layoutSwitched() { this.records.clear(); this.files.clear(); this.problems.clear(); this.written.clear(); this.scheduleRecords(0); }
  exists(path) {
    try {
      const vault = this.app?.vault;
      if (typeof path !== "string" || !path) return false;
      return Boolean(vault?.getAbstractFileByPath?.(path) || vault?.getAbstractFileByPath?.(path.normalize("NFC")) || vault?.getAbstractFileByPath?.(path.normalize("NFD")));
    } catch { return false; }
  }
  isArchived(path) { return archivedPath(path, this.app); }

  ingest(commits, { full = false, head = null, git = null, moves = null } = {}) {
    if (this.disposed) return;
    if (git) this.git = git;
    const rebuild = full || !this.gitRead;
    if (full) { this.events = []; this.last = new Map(); this.seq = 0; }
    const { events, last } = eventsOf(commits, Array.isArray(moves) ? moves : movesOf(commits), { before: this.last, archived: path => this.isArchived(path) });
    for (const event of events) { event.seq = ++this.seq; this.events.push(event); }
    this.last = last; this.gitRead = true; this.head = head;
    if (rebuild) this.reindex(); else this.indexEvents(events);
    void this.afterIngest();
  }
  reindex() {
    this.byPath = new Map(); this.arrivals = new Map(); this.deletions = []; this.factCount = 0;
    this.indexEvents(this.gitRead ? this.events : this.recordEvents());
  }
  indexEvents(events) {
    for (const event of events) {
      const key = nfc(event.path), own = this.byPath.get(key);
      if (own) own.push(event); else this.byPath.set(key, [event]);
      if (event.to) { const target = nfc(event.to), into = this.arrivals.get(target); if (into) into.push(event); else this.arrivals.set(target, [event]); }
      if (event.event !== "created") this.factCount++;
      if (event.event === "deleted") this.deletions.push(event);
    }
    this.cache = null;
  }
  async afterIngest() {
    try {
      const git = this.git;
      if (!git) return;
      this.upstream = typeof git.upstream === "function" ? await git.upstream() : null;
      if (await this.readDocumentIds()) this.moves?.saveIndex?.();
    } catch {}
    this.changed();
    void this.persist();
  }
  isTracked(path) {
    const now = Date.now(), memo = this.trackedMemo.get(path);
    if (memo && now - memo.at < TRACKED_MEMO_MS) return memo.value;
    let value = false;
    try { value = Boolean(this.tracked(path)); } catch { value = false; }
    this.trackedMemo.set(path, { value, at: now });
    return value;
  }
  async readDocumentIds() {
    const wanted = [...new Set(this.deletions.filter(event => SHA.test(event.blob || "") && !this.blobIds.has(event.blob) && this.isTracked(event.path)).map(event => event.blob))];
    for (let at = 0; at < wanted.length && !this.disposed; at += 200) {
      const results = await this.git.blobs(wanted.slice(at, at + 200), { maxBytes: DOCUMENT_ID_READ_MAX_BYTES });
      for (const blob of wanted.slice(at, at + 200)) this.blobIds.set(blob, documentIdOf(results.get(blob)?.text || ""));
    }
    if (wanted.length) this.cache = null;
    return wanted.length;
  }
  indexPart(encoder) {
    if (!this.gitRead) return null;
    const position = new Map(this.events.map((event, index) => [event, index]));
    return {
      events: this.events.map(event => [encoder.commit({ sha: event.commit, login: event.by, email: "", at: event.at }), EVENT_CODES.indexOf(event.event), encoder.path(event.path),
        event.to ? encoder.path(event.to) : -1, event.event === "deleted" && SHA.test(event.blob || "") ? event.blob : "", event.inferred ? EVENT_INFERRED : 0]),
      last: [...this.last].map(([path, event]) => [encoder.path(path), position.has(event) ? position.get(event) : -1]),
      blobs: [...this.blobIds],
    };
  }
  restorePart(part, decoder) {
    if (!part || typeof part !== "object" || !Array.isArray(part.events) || !Array.isArray(part.last) || !Array.isArray(part.blobs)) return null;
    const invalid = () => { throw new TypeError("Invalid document lifecycle state in the moves index."); };
    const events = part.events.map((row, index) => {
      if (!Array.isArray(row) || row.length !== 6 || !EVENT_CODES[row[1]] || typeof row[4] !== "string" || (row[4] && !SHA.test(row[4])) || !Number.isInteger(row[5])) invalid();
      const commit = decoder.commit(row[0]);
      const event = { event: EVENT_CODES[row[1]], path: decoder.path(row[2]), to: row[3] === -1 ? "" : decoder.path(row[3]), at: commit.at, by: commit.login || "", commit: commit.sha, seq: index + 1 };
      if (row[4]) event.blob = row[4];
      if (row[5] & EVENT_INFERRED) event.inferred = true;
      return event;
    });
    const last = new Map(part.last.map(row => {
      if (!Array.isArray(row) || row.length !== 2 || !Number.isInteger(row[1]) || row[1] < -1 || row[1] >= events.length) invalid();
      return [decoder.path(row[0]), row[1] === -1 ? { event: "arrived" } : events[row[1]]];
    }));
    const blobIds = new Map(part.blobs.map(row => {
      if (!Array.isArray(row) || row.length !== 2 || !SHA.test(row[0]) || (row[1] !== "" && !UUID.test(row[1]))) invalid();
      return [row[0], row[1]];
    }));
    return () => {
      if (this.disposed) return;
      this.events = events; this.last = last; this.seq = events.length; this.blobIds = blobIds; this.gitRead = true;
      this.reindex();
    };
  }
  documentIdFor(event) { return event.documentId || this.blobIds.get(event.blob) || ""; }

  scheduleRecords(delay = 1500) {
    if (this.disposed) return;
    clearTimeout(this.recordTimer);
    this.recordTimer = setTimeout(() => { void this.loadRecords().then(() => { if (!this.gitRead) { this.reindex(); this.changed(); } }).catch(() => {}); }, delay);
  }
  async folderFiles(folder) {
    const children = this.app?.vault?.getAbstractFileByPath?.(folder)?.children;
    if (Array.isArray(children)) return children.filter(child => !Array.isArray(child.children)).map(child => ({ path: child.path, size: child.stat?.size }));
    return (await this.app.vault.adapter.list(folder)).files.map(path => ({ path }));
  }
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
        if (!/\.json$/.test(file.path.split("/").at(-1))) continue;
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
  notice() { try { this.onNotice([...this.problems].map(([path, reason]) => ({ path, reason }))); } catch {} }
  recordEvents() {
    const list = [...this.records.values()], moved = new Set(list.filter(record => record.event === "moved").map(record => `${record.commit}\0${record.path}`));
    return list.filter(record => !(record.event === "deleted" && moved.has(`${record.commit}\0${record.path}`)))
      .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
      .map((record, index) => ({ event: record.event === "moved" && this.isArchived(record.to) ? "archived" : record.event, path: record.path, to: record.to, at: Date.parse(record.at),
        by: record.by, commit: record.commit, documentId: record.documentId, seq: index + 1 }));
  }
  pendingCandidates() {
    if (!this.gitRead || !this.upstream) return [];
    const out = [];
    for (const event of this.deletions) {
      if (!(event.at >= RECORDS_SINCE)) continue;
      if (SHA.test(event.blob || "") && !this.blobIds.has(event.blob)) continue;
      const id = recordId(event.commit, "moved", event.path);
      if (this.written.has(id)) continue;
      const live = this.liveWithId(this.documentIdFor(event), event.path);
      if (!live || !this.isTracked(event.path)) continue;
      out.push({ schema: SCHEMA, id, event: "moved", path: event.path, to: live, documentId: this.documentIdFor(event),
        at: new Date(event.at).toISOString(), by: validLogin(event.by) ? event.by : "", commit: event.commit });
    }
    return out;
  }
  async pendingRecords() {
    const candidates = this.pendingCandidates(), upstream = this.upstream, git = this.git, out = [];
    for (const record of candidates) {
      if (this.disposed || !git) break;
      try { if (await git.isAncestor(record.commit, upstream)) out.push(record); } catch { continue; }
    }
    return out;
  }
  async persist() {
    if (this.writing || this.disposed || !this.started) return;
    this.writing = true; this.blocked = false;
    try {
      const adapter = this.app.vault.adapter;
      for (const record of await this.pendingRecords()) {
        if (this.disposed) break;
        if (!this.canWrite()) { this.blocked = true; break; }
        try { validRecord(record); } catch { this.written.add(record.id); continue; }
        const path = recordAt("documents", record.id, record.at);
        if (await adapter.exists(path)) { this.written.add(record.id); continue; }
        await this.ensureFolder?.(path.slice(0, path.lastIndexOf("/")));
        if (this.disposed || !this.canWrite()) { this.blocked = true; break; }
        if (await adapter.exists(path)) { this.written.add(record.id); continue; }
        await adapter.write(path, recordText(record));
        this.written.add(record.id); this.records.set(record.id, record); this.files.set(path, record.id);
      }
    } catch { this.blocked = true; } finally { this.writing = false; }
  }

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
  latest(path, after = 0) { const list = this.byPath.get(nfc(path)) || []; for (let i = list.length - 1; i >= 0; i--) if (list[i].seq > after) return list[i]; return null; }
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
  status(path) {
    const from = typeof path === "string" ? path : "";
    try {
      if (!from || this.disposed) return this.result("unknown", from, from);
      if (this.exists(from)) return this.result("live", from, from);
      const lastMove = target => { const into = this.arrivals.get(nfc(target)) || []; return into[into.length - 1] || null; };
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
        return this.isTracked(fate.path) ? this.result("deleted", from, fate.path, fate) : this.result("unknown", from, from);
      }
      return this.result("unknown", from, from);
    } catch { return this.result("unknown", from, from); }
  }
  history(path) {
    try {
      if (typeof path !== "string" || !path) return [];
      const state = this.status(path);
      let current = ["moved", "archived", "deleted"].includes(state.state) ? state.path : path, before = Infinity;
      const out = [], seen = new Set();
      for (let step = 0; step < MAX_STEPS && !seen.has(nfc(current)); step++) {
        seen.add(nfc(current));
        const into = (this.arrivals.get(nfc(current)) || []).filter(event => event.seq < before).at(-1) || null;
        const own = (this.byPath.get(nfc(current)) || []).filter(event => event.seq < before && event.seq > (into?.seq ?? 0));
        out.push(...own.reverse());
        if (!into) break;
        out.push(into); before = into.seq; current = into.path;
      }
      return out.reverse().map(event => ({ event: event.event, path: event.path, ...(event.to ? { to: event.to } : {}), at: Number.isFinite(event.at) ? event.at : null, by: event.by || null, commit: event.commit || null }));
    } catch { return []; }
  }
  deletedPaths() {
    try {
      if (!this.cache) {
        const deleted = new Set(), queue = [];
        for (const [path, list] of this.byPath) if (list[list.length - 1]?.event === "deleted" && !this.exists(path) && this.status(path).state === "deleted") { deleted.add(path); queue.push(path); }
        for (let at = 0; at < queue.length && at < 100000; at++) {
          const target = queue[at];
          for (const move of this.arrivals.get(nfc(target)) || []) {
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
    const signature = JSON.stringify([this.deletedPaths().sort(), this.factCount, this.records.size, this.blobIds.size]);
    if (signature === this.signature) return;
    this.signature = signature;
    try { this.onChange(); } catch {}
  }
  listDeletedRecordPaths() {
    const paths = [];
    for (const [path, id] of this.files) {
      const record = this.records.get(id);
      if (record && record.event === "deleted") paths.push(path);
    }
    return paths.sort();
  }
  dispose() {
    this.disposed = true; clearTimeout(this.recordTimer); clearTimeout(this.changeTimer); this.unwatch?.();
    for (const ref of this.refs || []) this.app?.vault?.offref?.(ref);
    if (this.scopeRef) this.app?.workspace?.offref?.(this.scopeRef);
    this.events = []; this.byPath.clear(); this.arrivals.clear(); this.records.clear(); this.files.clear();
  }
}

module.exports = { DocumentLifecycle, eventsOf, recordId, recordText, validRecord, documentIdOf, SCHEMA };
