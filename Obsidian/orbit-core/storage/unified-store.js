"use strict";

const { createHash, randomUUID } = require("node:crypto");
const { monthOf } = require("./store-layout");
const { assertPhysicalPath, within } = require("./vault-paths");

const TASK_DB_SCHEMA = 1;
const TASK_STATUSES = Object.freeze(["todo", "doing", "in-review", "done", "cancelled"]);
const TASK_PRIORITIES = Object.freeze(["urgent", "high", "medium", "low", "none"]);
const TASK_EVENT_OPS = Object.freeze(["create", "update", "archive", "restore", "delete", "migrate"]);
const STATUS_ALIASES = Object.freeze({ backlog: "todo", "in-progress": "doing", canceled: "cancelled" });
const WRITE_QUEUES = new Map(), MAX_LINE_BYTES = 131072;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;
const MANAGED_START = /<!--\s*orbit-tasks:start\s*-->/i, MANAGED_END = /<!--\s*orbit-tasks:end\s*-->/i;

function statMtimeMs(info) {
  if (!info || typeof info !== "object") return NaN;
  if (typeof info.mtimeMs === "number" && Number.isFinite(info.mtimeMs)) return info.mtimeMs;
  if (typeof info.mtime === "number" && Number.isFinite(info.mtime)) return info.mtime;
  return info.mtime instanceof Date && Number.isFinite(info.mtime.getTime()) ? info.mtime.getTime() : NaN;
}
function makeUuid(seed = "") {
  if (seed) {
    const h = createHash("sha256").update(String(seed)).digest("hex");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
  }
  return typeof randomUUID === "function" ? randomUUID() : makeUuid(`${Date.now()}:${Math.random()}`);
}
const cleanList = list => (Array.isArray(list) ? [...new Set(list.map(x => String(x || "").trim()).filter(Boolean))] : []);
const str = (v, fb = "") => (typeof v === "string" ? v.trim() : fb);
const validIso = (v, fb) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : fb);
function validDateStr(value) {
  const s = String(value || "").trim(), m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return "";
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return dt.getUTCFullYear() === +m[1] && dt.getUTCMonth() === +m[2] - 1 && dt.getUTCDate() === +m[3] ? s : "";
}
const normStatus = v => { const s = STATUS_ALIASES[String(v || "todo").trim().toLowerCase()] || String(v || "todo").trim().toLowerCase(); return TASK_STATUSES.includes(s) ? s : "todo"; };
const normPriority = v => { const s = String(v || "none").trim().toLowerCase(); return TASK_PRIORITIES.includes(s) ? s : "none"; };

function normalizeTaskRecord(raw, { now = new Date().toISOString(), actor = "", device = "" } = {}) {
  if (!raw || typeof raw !== "object") return null;
  const title = String(raw.title ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 300);
  if (!title && !raw.deleted) return null;
  const status = normStatus(raw.status), updatedAt = validIso(raw.updatedAt, now);
  const src = raw.source && typeof raw.source === "object" ? raw.source : {};
  return Object.freeze({
    schema: TASK_DB_SCHEMA, id: String(raw.id || "").trim() || makeUuid(), title: title || "Untitled",
    body: typeof raw.body === "string" ? raw.body.slice(0, 32768) : "", status, priority: normPriority(raw.priority),
    due: validDateStr(raw.due), tags: Object.freeze(cleanList(raw.tags)), note: str(raw.note), parentId: str(raw.parentId),
    relatedIds: Object.freeze(cleanList(raw.relatedIds)), blockedBy: Object.freeze(cleanList(raw.blockedBy)),
    assignees: Object.freeze(cleanList(raw.assignees)), owner: str(raw.owner), createdBy: str(raw.createdBy, String(actor || "")),
    createdAt: validIso(raw.createdAt, now), updatedAt, completedAt: status === "done" ? validIso(raw.completedAt, updatedAt) : "",
    archived: raw.archived === true, deleted: raw.deleted === true,
    source: Object.freeze({
      kind: ["db", "migrated-md", "project", "note"].includes(src.kind) ? src.kind : "db",
      path: typeof src.path === "string" ? src.path : "", line: Number.isInteger(src.line) ? src.line : -1,
      ref: typeof src.ref === "string" ? src.ref : "",
    }),
    rev: Number.isSafeInteger(raw.rev) && raw.rev > 0 ? raw.rev : 1,
    device: typeof raw.device === "string" ? raw.device : String(device || ""),
  });
}

function fastIsoCompare(a, b) {
  if (typeof a === "string" && typeof b === "string" && a.length === 24 && b.length === 24
    && a.charCodeAt(23) === 90 && b.charCodeAt(23) === 90 && a.charCodeAt(10) === 84 && b.charCodeAt(10) === 84) {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  const ta = Date.parse(a || "") || 0, tb = Date.parse(b || "") || 0;
  return ta - tb;
}

function compareEventOrder(a, b) {
  const dt = fastIsoCompare(a?.at, b?.at);
  if (dt !== 0) return dt;
  const sa = Number(a?.seq) || 0, sb = Number(b?.seq) || 0;
  if (sa !== sb) return sa - sb;
  const ia = String(a?.eventId || a?.id || ""), ib = String(b?.eventId || b?.id || "");
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}

function applyTaskEventTo(byId, ev) {
  const id = String(ev.taskId || ev.patch?.id || ev.id || "").trim();
  if (!id) return null;
  const prev = byId.get(id), op = TASK_EVENT_OPS.includes(ev.op) ? ev.op : "update";
  const merged = { ...(prev || {}), ...(ev.patch || {}), id, updatedAt: ev.at || prev?.updatedAt || new Date().toISOString(), rev: (prev?.rev || 0) + 1 };
  if (op === "archive") merged.archived = true;
  else if (op === "restore") { merged.archived = false; merged.deleted = false; }
  else if (op === "delete") merged.deleted = true;
  const rec = normalizeTaskRecord(merged, { now: ev.at || new Date().toISOString(), actor: ev.actor, device: ev.device });
  if (rec) byId.set(id, rec);
  return rec ? { id, prev, rec } : null;
}

function foldTaskEvents(eventsIterable) {
  const byId = new Map();
  for (const ev of [...(eventsIterable || [])].filter(e => e && typeof e === "object" && e.kind !== "doc-meta").sort(compareEventOrder)) {
    applyTaskEventTo(byId, ev);
  }
  return byId;
}

function parseTaskJsonl(rawText) {
  const events = [], text = String(rawText ?? "").replace(/^\uFEFF/, "");
  let malformedLines = 0;
  if (!text) return { events, malformedLines };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (Buffer.byteLength(line, "utf8") > MAX_LINE_BYTES) { malformedLines++; continue; }
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) events.push(parsed);
      else malformedLines++;
    } catch { malformedLines++; }
  }
  return { events, malformedLines };
}
const serializeTaskEvent = event => `${JSON.stringify({ schema: TASK_DB_SCHEMA, ...event })}\n`;

async function ensureParentDirs(adapter, filePath) {
  const slash = filePath.lastIndexOf("/");
  if (slash <= 0 || typeof adapter?.mkdir !== "function") return;
  const folder = filePath.slice(0, slash);
  if (typeof adapter.exists === "function" && await adapter.exists(folder)) return;
  try { await adapter.mkdir(folder); return; } catch {}
  const parts = folder.split("/");
  for (let i = 1; i <= parts.length; i++) {
    const dir = parts.slice(0, i).join("/");
    if (typeof adapter.exists !== "function" || !(await adapter.exists(dir))) try { await adapter.mkdir(dir); } catch {}
  }
}

function atomicWriteFile(adapter, filePath, content, { queueKey = "", allowHiddenRoots = [] } = {}) {
  if (!adapter) return Promise.reject(new Error("atomicWriteFile requires an adapter."));
  const key = queueKey || filePath, prev = WRITE_QUEUES.get(key);
  const next = (async () => {
    if (prev) await prev.catch(() => {});
    const parts = String(filePath || "").split("/");
    const matchedRoot = allowHiddenRoots.find(r => within(filePath, r));
    const visibleParts = matchedRoot ? filePath.slice(matchedRoot.length).replace(/^\/+/, "").split("/").filter(Boolean) : parts;
    if (!parts.length || parts.some(seg => !seg || seg === "." || seg === ".." || seg.includes("\\"))
      || visibleParts.some(seg => seg.startsWith("."))) {
      throw new Error("Source resolves outside the vault or into a protected path.");
    }
    const base = typeof adapter.getBasePath === "function" ? adapter.getBasePath() : "";
    if (base) {
      assertPhysicalPath(base, filePath, { allowHiddenRoots });
      const fs = require("node:fs"), pathMod = require("node:path");
      if (fs.existsSync(base)) {
        const target = pathMod.join(base, ...filePath.split("/"));
        await fs.promises.mkdir(pathMod.dirname(target), { recursive: true });
        const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`;
        let moved = false;
        try { await fs.promises.writeFile(tmp, content, "utf8"); await fs.promises.rename(tmp, target); moved = true; }
        finally { if (!moved) await fs.promises.rm(tmp, { force: true }).catch(() => {}); }
        return;
      }
    }
    const slash = filePath.lastIndexOf("/");
    if (slash > 0 && typeof adapter.mkdir === "function") {
      const folder = filePath.slice(0, slash);
      if (typeof adapter.exists !== "function" || !(await adapter.exists(folder))) {
        try { await adapter.mkdir(folder); }
        catch { await ensureParentDirs(adapter, filePath); }
      }
    }
    await adapter.write(filePath, content);
  })();
  WRITE_QUEUES.set(key, next);
  return next.finally(() => { if (WRITE_QUEUES.get(key) === next) WRITE_QUEUES.delete(key); });
}

function migrateMarkdownTasks(markdownText, { sourcePath = "", actor = "", device = "", now = new Date().toISOString() } = {}) {
  const lines = String(markdownText ?? "").replace(/^\uFEFF/, "").split(/\r?\n/), tasks = [], keptLines = [], seenIds = new Set();
  let inManaged = false, preservedBlocks = 0, skipped = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (MANAGED_START.test(line)) { inManaged = true; continue; }
    if (MANAGED_END.test(line)) { inManaged = false; continue; }
    const m = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([^\]]?)\]\s+(.*)$/.exec(line);
    if (!m) { if (!inManaged) { keptLines.push(line); if (line.trim()) preservedBlocks++; } continue; }
    const box = m[2], body = m[3];
    const explicitId = /(?:^|\s)\^orbit-([0-9a-f-]{36})\b/i.exec(body)?.[1] || /<!--\s*orbit-id:([0-9a-f-]{36})\s*-->/i.exec(body)?.[1] || UUID_RE.exec(body)?.[0] || "";
    const statusHint = /<!--\s*orbit-status:([a-z-]+)\s*-->/i.exec(body)?.[1] || "";
    const due = validDateStr(/📅\s*(\d{4}-\d{2}-\d{2})/.exec(body)?.[1] || "");
    const priority = body.includes("🔺") ? "urgent" : body.includes("⏫") ? "high" : body.includes("🔼") ? "medium" : (body.includes("🔽") || body.includes("⏬")) ? "low" : "none";
    const status = /x/i.test(box) ? "done" : box === "-" ? "cancelled" : box === "/" ? "doing" : normStatus(statusHint || "todo");
    const cleanTitle = body.replace(/<!--[\s\S]*?-->/g, "").replace(/(?:^|\s)\^[A-Za-z0-9-]+\s*$/g, "").replace(/📅\s*\d{4}-\d{2}-\d{2}/g, "").replace(/[🔺⏫🔼🔽⏬]/g, "").replace(/\s+/g, " ").trim();
    if (!cleanTitle) { skipped++; continue; }
    const id = explicitId.toLowerCase() || makeUuid(`${sourcePath}\0${cleanTitle}\0${i}`);
    if (seenIds.has(id)) { skipped++; continue; }
    seenIds.add(id);
    const rec = normalizeTaskRecord({
      id, title: cleanTitle, status, priority, due, note: sourcePath, createdBy: actor, createdAt: now, updatedAt: now,
      source: { kind: "migrated-md", path: sourcePath, line: i, ref: explicitId ? `^orbit-${explicitId}` : "" },
    }, { now, actor, device });
    if (rec) tasks.push(rec);
  }
  return { tasks, keptText: keptLines.join("\n").replace(/\n{3,}/g, "\n\n").trim(), stats: { imported: tasks.length, skipped, preservedBlocks } };
}

function createUnifiedStore({
  adapter, folderOf, monthlyCollections = new Set(["tasksDb"]), actor = () => "", device = () => "local", cacheFile = "", onChange = () => {},
} = {}) {
  if (!adapter || typeof folderOf !== "function") throw new Error("createUnifiedStore requires adapter and folderOf.");
  const fileCache = new Map();
  let tasks = new Map(), docMeta = new Map(), byNoteIdx = new Map(), byStatusIdx = new Map();
  let rev = 0, seq = 0, disposed = false, lastEvent = null;
  const safeSeg = v => String(v || "local").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-") || "local";
  const idxPut = (map, k, id, rec) => { let b = map.get(k); if (!b) map.set(k, (b = new Map())); b.set(id, rec); };
  const idxDel = (map, k, id) => { const b = map.get(k); if (b) { b.delete(id); if (!b.size) map.delete(k); } };
  function indexTask(prev, rec) {
    if (prev && !prev.deleted) {
      if (prev.note && (rec.deleted || rec.note !== prev.note)) idxDel(byNoteIdx, prev.note, prev.id);
      if (rec.deleted || rec.status !== prev.status) idxDel(byStatusIdx, prev.status, prev.id);
    }
    if (rec && !rec.deleted) {
      if (rec.note) idxPut(byNoteIdx, rec.note, rec.id, rec);
      idxPut(byStatusIdx, rec.status, rec.id, rec);
    }
  }
  function applyIncremental(ev) {
    if (ev.kind === "doc-meta") {
      if (typeof ev.path !== "string" || !ev.path) return;
      if (ev.op === "delete") docMeta.delete(ev.path);
      else {
        const prev = docMeta.get(ev.path) || {};
        docMeta.set(ev.path, Object.freeze({ ...prev, ...(ev.patch || {}), path: ev.path, updatedAt: ev.at || prev.updatedAt || "" }));
      }
      return;
    }
    const res = applyTaskEventTo(tasks, ev);
    if (res) indexTask(res.prev, res.rec);
  }

  function refoldAll() {
    const allEvents = [];
    for (const entry of fileCache.values()) allEvents.push(...entry.events);
    allEvents.sort(compareEventOrder);
    lastEvent = allEvents.length ? allEvents[allEvents.length - 1] : null;
    tasks = new Map();
    docMeta = new Map();
    byNoteIdx = new Map();
    byStatusIdx = new Map();
    for (const ev of allEvents) if (ev && typeof ev === "object") applyIncremental(ev);
  }
  async function listJsonlFiles(root) {
    const out = [];
    if (!(await adapter.exists?.(root))) return out;
    const walk = async dir => {
      const listing = await adapter.list(dir);
      for (const f of listing?.files || []) if (f.endsWith(".jsonl") || f.endsWith(".json")) out.push(f);
      for (const sub of listing?.folders || []) await walk(sub);
    };
    await walk(root);
    return out;
  }
  async function readOneFile(filePath) {
    const st = typeof adapter.stat === "function" ? await adapter.stat(filePath).catch(() => null) : null;
    const mtime = statMtimeMs(st), size = Number(st?.size), cached = fileCache.get(filePath);
    if (cached && Number.isFinite(mtime) && cached.mtime === mtime && cached.size === size) return false;
    const raw = await adapter.read(filePath);
    let events = [];
    if (filePath.endsWith(".jsonl")) events = parseTaskJsonl(raw).events;
    else try { const p = JSON.parse(raw); events = Array.isArray(p?.events) ? p.events : Array.isArray(p) ? p : []; } catch {}
    fileCache.set(filePath, { mtime, size, events });
    return true;
  }
  async function load() {
    if (disposed) return { revision: rev, count: tasks.size };
    const files = await listJsonlFiles(folderOf("tasksDb")), present = new Set(files);
    let changed = false;
    for (const old of [...fileCache.keys()]) if (!present.has(old)) { fileCache.delete(old); changed = true; }
    for (let i = 0; i < files.length; i += 32) {
      const results = await Promise.all(files.slice(i, i + 32).map(f => readOneFile(f).catch(() => false)));
      if (results.some(Boolean)) changed = true;
    }
    if (changed || rev === 0) { refoldAll(); rev++; }
    return { revision: rev, count: tasks.size };
  }
  function ownWritePath(at) {
    const root = folderOf("tasksDb"), name = `${safeSeg(actor())}--${safeSeg(device())}.jsonl`;
    return monthlyCollections.has("tasksDb") ? `${root}/${monthOf(at) || monthOf(new Date().toISOString())}/${name}` : `${root}/${name}`;
  }
  async function appendBatch(events, { silent = false } = {}) {
    if (!events.length) return;
    const byFile = new Map(), changedIds = new Set();
    let monotonic = true;
    for (const ev of events) {
      const p = ownWritePath(ev.at);
      let list = byFile.get(p);
      if (!list) byFile.set(p, (list = []));
      list.push(ev);
      changedIds.add(ev.id || ev.path || "");
      if (monotonic && lastEvent && compareEventOrder(lastEvent, ev) > 0) monotonic = false;
    }
    for (const [filePath, list] of byFile) {
      let payload = "";
      for (let i = 0; i < list.length; i++) payload += serializeTaskEvent(list[i]);
      await ensureParentDirs(adapter, filePath);
      if (typeof adapter.append === "function" && await adapter.exists?.(filePath)) await adapter.append(filePath, payload);
      else {
        const existing = (await adapter.exists?.(filePath)) ? await adapter.read(filePath).catch(() => "") : "";
        await atomicWriteFile(adapter, filePath, existing + payload);
      }
      let cached = fileCache.get(filePath);
      if (!cached) fileCache.set(filePath, (cached = { mtime: NaN, size: NaN, events: [] }));
      for (let i = 0; i < list.length; i++) cached.events.push(list[i]);
      const st = typeof adapter.stat === "function" ? await adapter.stat(filePath).catch(() => null) : null;
      cached.mtime = statMtimeMs(st);
      cached.size = Number(st?.size);
    }
    if (monotonic) {
      for (let i = 0; i < events.length; i++) {
        applyIncremental(events[i]);
        lastEvent = events[i];
      }
    } else refoldAll();
    rev++;
    if (!silent) onChange({ collection: "tasksDb", changedIds, revision: rev });
  }
  const appendEvent = (event, opts) => appendBatch([event], opts);
  async function upsert(patch, { op = "", dryRun = false, silent = false } = {}) {
    if (disposed) throw new Error("UnifiedStore is disposed.");
    const now = new Date().toISOString(), id = String(patch?.id || "").trim() || makeUuid(), prev = tasks.get(id);
    const resolvedOp = TASK_EVENT_OPS.includes(op) ? op : (prev ? "update" : "create");
    const candidate = normalizeTaskRecord({ ...(prev || {}), ...patch, id, updatedAt: now, rev: (prev?.rev || 0) + 1 }, { now, actor: actor(), device: device() });
    if (!candidate) throw new Error("Invalid task record.");
    if (dryRun) return candidate;
    await appendEvent({ eventId: makeUuid(), op: resolvedOp, id, at: now, seq: ++seq, actor: actor(), device: device(), patch: { ...patch, id } }, { silent });
    return tasks.get(id) || candidate;
  }
  async function upsertMany(patches, { op = "", dryRun = false, silent = false } = {}) {
    if (disposed) throw new Error("UnifiedStore is disposed.");
    const list = Array.isArray(patches) ? patches : [];
    if (!list.length) return [];
    const now = new Date().toISOString(), who = actor(), dev = device(), events = [], preview = [], seen = new Map();
    for (const patch of list) {
      const id = String(patch?.id || "").trim() || makeUuid(), prev = seen.has(id) ? seen.get(id) : tasks.get(id);
      const resolvedOp = TASK_EVENT_OPS.includes(op) ? op : (prev ? "update" : "create");
      const candidate = normalizeTaskRecord({ ...(prev || {}), ...patch, id, updatedAt: now, rev: (prev?.rev || 0) + 1 }, { now, actor: who, device: dev });
      if (!candidate) throw new Error("Invalid task record.");
      seen.set(id, candidate);
      preview.push(candidate);
      events.push({ eventId: makeUuid(), op: resolvedOp, id, at: now, seq: ++seq, actor: who, device: dev, patch: { ...patch, id } });
    }
    if (dryRun) return preview;
    await appendBatch(events, { silent });
    return preview.map(c => tasks.get(c.id) || c);
  }

  return {
    load, revision: () => rev,
    list(filter = {}) {
      const out = [], st = filter.status ? normStatus(filter.status) : "";
      const source = !filter.includeDeleted
        ? (filter.note ? (byNoteIdx.get(filter.note)?.values() || []) : st ? (byStatusIdx.get(st)?.values() || []) : tasks.values())
        : tasks.values();
      for (const rec of source) {
        if ((rec.deleted && !filter.includeDeleted) || (rec.archived && !filter.includeArchived)) continue;
        if ((st && rec.status !== st) || (filter.note && rec.note !== filter.note) || (filter.assignee && !rec.assignees.includes(filter.assignee))) continue;
        out.push(rec);
      }
      return out;
    },
    get: id => { const r = tasks.get(String(id || "")); return r && !r.deleted ? r : null; },
    byNote: notePath => [...(byNoteIdx.get(String(notePath || ""))?.values() || [])],
    byStatus: status => [...(byStatusIdx.get(normStatus(status))?.values() || [])],
    upsert, upsertMany,
    archive: (id, opts = {}) => (tasks.has(id) ? upsert({ id, archived: true }, { ...opts, op: "archive" }) : Promise.resolve(null)),
    restore: (id, opts = {}) => (tasks.has(id) ? upsert({ id, archived: false, deleted: false }, { ...opts, op: "restore" }) : Promise.resolve(null)),
    remove: async (id, opts = {}) => (!tasks.has(id) ? false : (await upsert({ id, deleted: true }, { ...opts, op: "delete" }), true)),
    getDocMeta: notePath => docMeta.get(String(notePath || "")) || null,
    listDocMeta: () => [...docMeta.values()],
    async setDocMeta(notePath, patch, { dryRun = false, silent = false } = {}) {
      const p = String(notePath || "").trim();
      if (!p) throw new Error("setDocMeta requires a note path.");
      const now = new Date().toISOString(), next = Object.freeze({ ...(docMeta.get(p) || {}), ...patch, path: p, updatedAt: now });
      if (dryRun) return next;
      await appendEvent({ eventId: makeUuid(), kind: "doc-meta", op: "update", path: p, at: now, seq: ++seq, actor: actor(), device: device(), patch }, { silent });
      return docMeta.get(p) || next;
    },
    async migrateFromMarkdown(sourcePath, raw, { dryRun = false, actor: mActor = actor(), device: mDevice = device() } = {}) {
      const plan = migrateMarkdownTasks(raw, { sourcePath, actor: mActor, device: mDevice });
      if (dryRun || !plan.tasks.length) return { ...plan, applied: false };
      const pending = plan.tasks.filter(rec => !tasks.has(rec.id));
      if (pending.length) await upsertMany(pending, { op: "migrate", silent: false });
      return { ...plan, stats: { ...plan.stats, imported: pending.length }, applied: pending.length > 0 };
    },
    async invalidate(changedPaths = null) {
      if (disposed) return { changedIds: new Set(), revision: rev };
      const before = new Map(tasks), root = folderOf("tasksDb");
      if (!Array.isArray(changedPaths) || !changedPaths.length) await load();
      else {
        let dirty = false;
        for (const p of changedPaths) {
          if (!within(p, root)) continue;
          if (await adapter.exists?.(p)) { try { if (await readOneFile(p)) dirty = true; } catch {} }
          else if (fileCache.delete(p)) dirty = true;
        }
        if (dirty) { refoldAll(); rev++; }
      }
      const changedIds = new Set();
      for (const [id, rec] of tasks) if (before.get(id) !== rec) changedIds.add(id);
      for (const id of before.keys()) if (!tasks.has(id)) changedIds.add(id);
      if (changedIds.size) onChange({ collection: "tasksDb", changedIds, revision: rev });
      return { changedIds, revision: rev };
    },
    async compact({ olderThanDays = 30 } = {}) {
      const cutoff = Date.now() - Math.max(1, Number(olderThanDays) || 30) * 864e5, root = folderOf("tasksDb"), oldFiles = [], events = [];
      for (const [f, entry] of fileCache) {
        if (f.endsWith(".jsonl") && entry.events.length && entry.events.every(e => (Date.parse(e.at) || 0) < cutoff)) {
          oldFiles.push(f);
          events.push(...entry.events);
        }
      }
      if (!oldFiles.length) return { packedFiles: 0, keptEvents: 0 };
      const folded = [...foldTaskEvents(events).values()].map(rec => ({ eventId: makeUuid(), op: "update", id: rec.id, at: rec.updatedAt, actor: rec.createdBy, device: rec.device, patch: rec }));
      const packPath = `${root}/packs/${makeUuid()}.json`;
      await atomicWriteFile(adapter, packPath, `${JSON.stringify({ schema: TASK_DB_SCHEMA, events: folded })}\n`);
      for (const f of oldFiles) { await adapter.remove?.(f).catch(() => {}); fileCache.delete(f); }
      await readOneFile(packPath);
      refoldAll();
      rev++;
      return { packedFiles: oldFiles.length, keptEvents: folded.length };
    },
    dispose() {
      disposed = true;
      lastEvent = null;
      for (const m of [fileCache, tasks, docMeta, byNoteIdx, byStatusIdx]) m.clear();
      void cacheFile;
    },
  };
}

module.exports = {
  TASK_DB_SCHEMA, TASK_STATUSES, TASK_PRIORITIES, TASK_EVENT_OPS, createUnifiedStore, normalizeTaskRecord,
  foldTaskEvents, migrateMarkdownTasks, parseTaskJsonl, serializeTaskEvent, atomicWriteFile, statMtimeMs,
};
