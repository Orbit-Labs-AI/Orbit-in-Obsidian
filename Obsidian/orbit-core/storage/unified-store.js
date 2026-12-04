"use strict";

const { createHash, randomUUID } = require("node:crypto");
const { monthOf } = require("./store-layout");
const { assertPhysicalPath, within } = require("./vault-paths");

const TASK_DB_SCHEMA = 1;
const TASK_STATUSES = Object.freeze(["todo", "doing", "in-review", "done", "cancelled"]);
const TASK_PRIORITIES = Object.freeze(["urgent", "high", "medium", "low", "none"]);
const TASK_EVENT_OPS = Object.freeze(["create", "update", "archive", "restore", "delete", "migrate"]);
const STATUS_ALIASES = Object.freeze({ backlog: "todo", "in-progress": "doing", canceled: "cancelled" });
const WRITE_QUEUES = new Map();
const MAX_LINE_BYTES = 131072;

function statMtimeMs(info) {
  if (!info || typeof info !== "object") return NaN;
  if (typeof info.mtimeMs === "number" && Number.isFinite(info.mtimeMs)) return info.mtimeMs;
  if (typeof info.mtime === "number" && Number.isFinite(info.mtime)) return info.mtime;
  if (info.mtime instanceof Date) {
    const ms = info.mtime.getTime();
    return Number.isFinite(ms) ? ms : NaN;
  }
  return NaN;
}

function makeUuid(seed = "") {
  if (seed) {
    const h = createHash("sha256").update(String(seed)).digest("hex");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
  }
  return typeof randomUUID === "function" ? randomUUID() : makeUuid(`${Date.now()}:${Math.random()}`);
}

const cleanList = list => (Array.isArray(list) ? [...new Set(list.map(x => String(x || "").trim()).filter(Boolean))] : []);

function validDateStr(value) {
  const s = String(value || "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return "";
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? s : "";
}

function normStatus(value) {
  const raw = String(value || "todo").trim().toLowerCase();
  const mapped = STATUS_ALIASES[raw] || raw;
  return TASK_STATUSES.includes(mapped) ? mapped : "todo";
}

function normPriority(value) {
  const raw = String(value || "none").trim().toLowerCase();
  return TASK_PRIORITIES.includes(raw) ? raw : "none";
}

function normalizeTaskRecord(raw, { now = new Date().toISOString(), actor = "", device = "" } = {}) {
  if (!raw || typeof raw !== "object") return null;
  const title = String(raw.title ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 300);
  const id = String(raw.id || "").trim() || makeUuid();
  if (!title && !raw.deleted) return null;
  const status = normStatus(raw.status);
  const createdAt = typeof raw.createdAt === "string" && Number.isFinite(Date.parse(raw.createdAt)) ? raw.createdAt : now;
  const updatedAt = typeof raw.updatedAt === "string" && Number.isFinite(Date.parse(raw.updatedAt)) ? raw.updatedAt : now;
  const completedAt = status === "done"
    ? (typeof raw.completedAt === "string" && Number.isFinite(Date.parse(raw.completedAt)) ? raw.completedAt : updatedAt)
    : "";
  const src = raw.source && typeof raw.source === "object" ? raw.source : {};
  return Object.freeze({
    schema: TASK_DB_SCHEMA,
    id,
    title: title || "Untitled",
    body: typeof raw.body === "string" ? raw.body.slice(0, 32768) : "",
    status,
    priority: normPriority(raw.priority),
    due: validDateStr(raw.due),
    tags: Object.freeze(cleanList(raw.tags)),
    note: typeof raw.note === "string" ? raw.note.trim() : "",
    parentId: typeof raw.parentId === "string" ? raw.parentId.trim() : "",
    relatedIds: Object.freeze(cleanList(raw.relatedIds)),
    blockedBy: Object.freeze(cleanList(raw.blockedBy)),
    assignees: Object.freeze(cleanList(raw.assignees)),
    owner: typeof raw.owner === "string" ? raw.owner.trim() : "",
    createdBy: typeof raw.createdBy === "string" ? raw.createdBy.trim() : String(actor || ""),
    createdAt,
    updatedAt,
    completedAt,
    archived: raw.archived === true,
    deleted: raw.deleted === true,
    source: Object.freeze({
      kind: ["db", "migrated-md", "project", "note"].includes(src.kind) ? src.kind : "db",
      path: typeof src.path === "string" ? src.path : "",
      line: Number.isInteger(src.line) ? src.line : -1,
      ref: typeof src.ref === "string" ? src.ref : "",
    }),
    rev: Number.isSafeInteger(raw.rev) && raw.rev > 0 ? raw.rev : 1,
    device: typeof raw.device === "string" ? raw.device : String(device || ""),
  });
}

function compareEventOrder(a, b) {
  const ta = Date.parse(a?.at || "") || 0, tb = Date.parse(b?.at || "") || 0;
  if (ta !== tb) return ta - tb;
  const sa = Number(a?.seq) || 0, sb = Number(b?.seq) || 0;
  if (sa !== sb) return sa - sb;
  const ia = String(a?.eventId || a?.id || ""), ib = String(b?.eventId || b?.id || "");
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}

function foldTaskEvents(eventsIterable) {
  const ordered = [...(eventsIterable || [])].filter(e => e && typeof e === "object" && e.kind !== "doc-meta").sort(compareEventOrder);
  const byId = new Map();
  for (const ev of ordered) {
    const id = String(ev.taskId || ev.patch?.id || ev.id || "").trim();
    if (!id) continue;
    const prev = byId.get(id);
    const op = TASK_EVENT_OPS.includes(ev.op) ? ev.op : "update";
    const merged = { ...(prev || {}), ...(ev.patch || {}), id, updatedAt: ev.at || prev?.updatedAt || new Date().toISOString(), rev: (prev?.rev || 0) + 1 };
    if (op === "archive") merged.archived = true;
    else if (op === "restore") { merged.archived = false; merged.deleted = false; }
    else if (op === "delete") merged.deleted = true;
    const rec = normalizeTaskRecord(merged, { now: ev.at || new Date().toISOString(), actor: ev.actor, device: ev.device });
    if (rec) byId.set(id, rec);
  }
  return byId;
}

function foldDocMetaEvents(eventsIterable) {
  const ordered = [...(eventsIterable || [])].filter(e => e && e.kind === "doc-meta" && typeof e.path === "string" && e.path).sort(compareEventOrder);
  const byPath = new Map();
  for (const ev of ordered) {
    const prev = byPath.get(ev.path) || {};
    const next = { ...prev, ...(ev.patch || {}), path: ev.path, updatedAt: ev.at || prev.updatedAt || "" };
    if (ev.op === "delete") byPath.delete(ev.path);
    else byPath.set(ev.path, Object.freeze(next));
  }
  return byPath;
}

function parseTaskJsonl(rawText) {
  const events = [];
  let malformedLines = 0;
  const text = String(rawText ?? "").replace(/^\uFEFF/, "");
  if (!text) return { events, malformedLines };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (Buffer.byteLength(line, "utf8") > MAX_LINE_BYTES) { malformedLines += 1; continue; }
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) events.push(parsed);
      else malformedLines += 1;
    } catch { malformedLines += 1; }
  }
  return { events, malformedLines };
}

function serializeTaskEvent(event) {
  return `${JSON.stringify({ schema: TASK_DB_SCHEMA, ...event })}\n`;
}

async function ensureParentDirs(adapter, filePath) {
  const slash = filePath.lastIndexOf("/");
  if (slash <= 0 || typeof adapter?.mkdir !== "function") return;
  const folder = filePath.slice(0, slash);
  if (typeof adapter.exists === "function" && await adapter.exists(folder)) return;
  try { await adapter.mkdir(folder); return; } catch {}
  const parts = folder.split("/");
  for (let i = 1; i <= parts.length; i++) {
    const dir = parts.slice(0, i).join("/");
    if (typeof adapter.exists !== "function" || !(await adapter.exists(dir))) {
      try { await adapter.mkdir(dir); } catch {}
    }
  }
}

function atomicWriteFile(adapter, filePath, content, { queueKey = "" } = {}) {
  if (!adapter) return Promise.reject(new Error("atomicWriteFile requires an adapter."));
  const key = queueKey || filePath;
  const prev = WRITE_QUEUES.get(key);
  const run = async () => {
    if (prev) await prev.catch(() => {});
    const base = typeof adapter.getBasePath === "function" ? adapter.getBasePath() : "";
    if (base) {
      assertPhysicalPath(base, filePath);
      const fs = require("node:fs"), pathMod = require("node:path");
      if (fs.existsSync(base)) {
        const target = pathMod.join(base, ...filePath.split("/"));
        await fs.promises.mkdir(pathMod.dirname(target), { recursive: true });
        const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`;
        let moved = false;
        try {
          await fs.promises.writeFile(tmp, content, "utf8");
          await fs.promises.rename(tmp, target);
          moved = true;
        } finally {
          if (!moved) await fs.promises.rm(tmp, { force: true }).catch(() => {});
        }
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
  };
  const next = run();
  WRITE_QUEUES.set(key, next);
  return next.finally(() => { if (WRITE_QUEUES.get(key) === next) WRITE_QUEUES.delete(key); });
}

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;
const MANAGED_START = /<!--\s*orbit-tasks:start\s*-->/i;
const MANAGED_END = /<!--\s*orbit-tasks:end\s*-->/i;

function migrateMarkdownTasks(markdownText, { sourcePath = "", actor = "", device = "", now = new Date().toISOString() } = {}) {
  const lines = String(markdownText ?? "").replace(/^\uFEFF/, "").split(/\r?\n/);
  const tasks = [], keptLines = [];
  let inManaged = false, preservedBlocks = 0, skipped = 0;
  const seenIds = new Set();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (MANAGED_START.test(line)) { inManaged = true; continue; }
    if (MANAGED_END.test(line)) { inManaged = false; continue; }
    const m = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([^\]]?)\]\s+(.*)$/.exec(line);
    if (!m) {
      if (!inManaged) {
        keptLines.push(line);
        if (line.trim()) preservedBlocks += 1;
      }
      continue;
    }
    const box = m[2], body = m[3];
    const explicitId = (/(?:^|\s)\^orbit-([0-9a-f-]{36})\b/i.exec(body)?.[1]
      || /<!--\s*orbit-id:([0-9a-f-]{36})\s*-->/i.exec(body)?.[1]
      || (UUID_RE.test(body) ? UUID_RE.exec(body)[0] : "")) || "";
    const statusHint = /<!--\s*orbit-status:([a-z-]+)\s*-->/i.exec(body)?.[1] || "";
    const due = validDateStr(/📅\s*(\d{4}-\d{2}-\d{2})/.exec(body)?.[1] || "");
    const priority = body.includes("🔺") ? "urgent" : body.includes("⏫") ? "high" : body.includes("🔼") ? "medium" : (body.includes("🔽") || body.includes("⏬")) ? "low" : "none";
    const status = /x/i.test(box) ? "done" : box === "-" ? "cancelled" : box === "/" ? "doing" : normStatus(statusHint || "todo");
    const cleanTitle = body
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/(?:^|\s)\^[A-Za-z0-9-]+\s*$/g, "")
      .replace(/📅\s*\d{4}-\d{2}-\d{2}/g, "")
      .replace(/[🔺⏫🔼🔽⏬]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleanTitle) { skipped += 1; continue; }
    let id = explicitId.toLowerCase() || makeUuid(`${sourcePath}\0${cleanTitle}\0${i}`);
    if (seenIds.has(id)) { skipped += 1; continue; }
    seenIds.add(id);
    const rec = normalizeTaskRecord({
      id, title: cleanTitle, status, priority, due, note: sourcePath, createdBy: actor,
      createdAt: now, updatedAt: now, source: { kind: "migrated-md", path: sourcePath, line: i, ref: explicitId ? `^orbit-${explicitId}` : "" },
    }, { now, actor, device });
    if (rec) tasks.push(rec);
  }
  const keptText = keptLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { tasks, keptText, stats: { imported: tasks.length, skipped, preservedBlocks } };
}

function createUnifiedStore({
  adapter,
  folderOf,
  monthlyCollections = new Set(["tasksDb"]),
  actor = () => "",
  device = () => "local",
  cacheFile = "",
  onChange = () => {},
} = {}) {
  if (!adapter || typeof folderOf !== "function") throw new Error("createUnifiedStore requires adapter and folderOf.");
  const fileCache = new Map();
  let tasks = new Map();
  let docMeta = new Map();
  let byNoteIdx = new Map();
  let byStatusIdx = new Map();
  let rev = 0;
  let seq = 0;
  let disposed = false;

  const safeSeg = v => String(v || "local").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-") || "local";

  function rebuildIndexes() {
    const nextNote = new Map(), nextStatus = new Map();
    for (const rec of tasks.values()) {
      if (rec.deleted) continue;
      if (rec.note) {
        let arr = nextNote.get(rec.note);
        if (!arr) nextNote.set(rec.note, (arr = []));
        arr.push(rec);
      }
      let sArr = nextStatus.get(rec.status);
      if (!sArr) nextStatus.set(rec.status, (sArr = []));
      sArr.push(rec);
    }
    byNoteIdx = nextNote;
    byStatusIdx = nextStatus;
  }

  function refoldAll() {
    const allEvents = [];
    for (const entry of fileCache.values()) allEvents.push(...entry.events);
    tasks = foldTaskEvents(allEvents);
    docMeta = foldDocMetaEvents(allEvents);
    rebuildIndexes();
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
    const mtime = statMtimeMs(st), size = Number(st?.size);
    const cached = fileCache.get(filePath);
    if (cached && Number.isFinite(mtime) && cached.mtime === mtime && cached.size === size) return false;
    const raw = await adapter.read(filePath);
    let events = [];
    if (filePath.endsWith(".jsonl")) {
      events = parseTaskJsonl(raw).events;
    } else {
      try {
        const parsed = JSON.parse(raw);
        events = Array.isArray(parsed?.events) ? parsed.events : Array.isArray(parsed) ? parsed : [];
      } catch {}
    }
    fileCache.set(filePath, { mtime, size, events });
    return true;
  }

  async function load() {
    if (disposed) return { revision: rev, count: tasks.size };
    const root = folderOf("tasksDb");
    const files = await listJsonlFiles(root);
    const present = new Set(files);
    let changed = false;
    for (const old of [...fileCache.keys()]) if (!present.has(old)) { fileCache.delete(old); changed = true; }
    for (const f of files) {
      try { if (await readOneFile(f)) changed = true; } catch {}
    }
    if (changed || rev === 0) {
      refoldAll();
      rev += 1;
    }
    return { revision: rev, count: tasks.size };
  }

  function ownWritePath(at) {
    const root = folderOf("tasksDb");
    const name = `${safeSeg(actor())}--${safeSeg(device())}.jsonl`;
    if (monthlyCollections.has("tasksDb")) {
      const month = monthOf(at) || monthOf(new Date().toISOString());
      return `${root}/${month}/${name}`;
    }
    return `${root}/${name}`;
  }

  async function appendEvent(event, { silent = false } = {}) {
    const filePath = ownWritePath(event.at);
    const line = serializeTaskEvent(event);
    await ensureParentDirs(adapter, filePath);
    if (typeof adapter.append === "function" && await adapter.exists?.(filePath)) {
      await adapter.append(filePath, line);
    } else {
      const existing = (await adapter.exists?.(filePath)) ? await adapter.read(filePath).catch(() => "") : "";
      await atomicWriteFile(adapter, filePath, existing + line);
    }
    const cached = fileCache.get(filePath) || { mtime: NaN, size: NaN, events: [] };
    cached.events = [...cached.events, event];
    const st = typeof adapter.stat === "function" ? await adapter.stat(filePath).catch(() => null) : null;
    cached.mtime = statMtimeMs(st);
    cached.size = Number(st?.size);
    fileCache.set(filePath, cached);
    refoldAll();
    rev += 1;
    if (!silent) onChange({ collection: "tasksDb", changedIds: new Set([event.id || event.path || ""]), revision: rev });
  }

  async function upsert(patch, { op = "", dryRun = false, silent = false } = {}) {
    if (disposed) throw new Error("UnifiedStore is disposed.");
    const now = new Date().toISOString();
    const id = String(patch?.id || "").trim() || makeUuid();
    const prev = tasks.get(id);
    const resolvedOp = TASK_EVENT_OPS.includes(op) ? op : (prev ? "update" : "create");
    const candidate = normalizeTaskRecord({ ...(prev || {}), ...patch, id, updatedAt: now, rev: (prev?.rev || 0) + 1 }, { now, actor: actor(), device: device() });
    if (!candidate) throw new Error("Invalid task record.");
    if (dryRun) return candidate;
    await appendEvent({ eventId: makeUuid(), op: resolvedOp, id, at: now, seq: ++seq, actor: actor(), device: device(), patch: { ...patch, id } }, { silent });
    return tasks.get(id) || candidate;
  }

  return {
    load,
    revision: () => rev,
    list(filter = {}) {
      const out = [];
      for (const rec of tasks.values()) {
        if (rec.deleted && !filter.includeDeleted) continue;
        if (rec.archived && !filter.includeArchived) continue;
        if (filter.status && rec.status !== normStatus(filter.status)) continue;
        if (filter.note && rec.note !== filter.note) continue;
        if (filter.assignee && !rec.assignees.includes(filter.assignee)) continue;
        out.push(rec);
      }
      return out;
    },
    get: id => { const r = tasks.get(String(id || "")); return r && !r.deleted ? r : null; },
    byNote: notePath => [...(byNoteIdx.get(String(notePath || "")) || [])],
    byStatus: status => [...(byStatusIdx.get(normStatus(status)) || [])],
    upsert,
    archive: (id, opts = {}) => (tasks.has(id) ? upsert({ id, archived: true }, { ...opts, op: "archive" }) : Promise.resolve(null)),
    restore: (id, opts = {}) => (tasks.has(id) ? upsert({ id, archived: false, deleted: false }, { ...opts, op: "restore" }) : Promise.resolve(null)),
    remove: async (id, opts = {}) => {
      if (!tasks.has(id)) return false;
      await upsert({ id, deleted: true }, { ...opts, op: "delete" });
      return true;
    },
    getDocMeta: notePath => docMeta.get(String(notePath || "")) || null,
    listDocMeta: () => [...docMeta.values()],
    async setDocMeta(notePath, patch, { dryRun = false, silent = false } = {}) {
      const p = String(notePath || "").trim();
      if (!p) throw new Error("setDocMeta requires a note path.");
      const now = new Date().toISOString();
      const next = Object.freeze({ ...(docMeta.get(p) || {}), ...patch, path: p, updatedAt: now });
      if (dryRun) return next;
      await appendEvent({ eventId: makeUuid(), kind: "doc-meta", op: "update", path: p, at: now, seq: ++seq, actor: actor(), device: device(), patch }, { silent });
      return docMeta.get(p) || next;
    },
    async migrateFromMarkdown(sourcePath, raw, { dryRun = false, actor: mActor = actor(), device: mDevice = device() } = {}) {
      const plan = migrateMarkdownTasks(raw, { sourcePath, actor: mActor, device: mDevice });
      if (dryRun || !plan.tasks.length) return { ...plan, applied: false };
      let imported = 0;
      for (const rec of plan.tasks) {
        if (tasks.has(rec.id)) continue;
        await upsert(rec, { op: "migrate", silent: true });
        imported += 1;
      }
      if (imported > 0) onChange({ collection: "tasksDb", changedIds: new Set(plan.tasks.map(t => t.id)), revision: rev });
      return { ...plan, stats: { ...plan.stats, imported }, applied: imported > 0 };
    },
    async invalidate(changedPaths = null) {
      if (disposed) return { changedIds: new Set(), revision: rev };
      const before = new Map(tasks);
      const root = folderOf("tasksDb");
      if (!Array.isArray(changedPaths) || !changedPaths.length) {
        await load();
      } else {
        let dirty = false;
        for (const p of changedPaths) {
          if (!within(p, root)) continue;
          if (await adapter.exists?.(p)) {
            try { if (await readOneFile(p)) dirty = true; } catch {}
          } else if (fileCache.delete(p)) dirty = true;
        }
        if (dirty) { refoldAll(); rev += 1; }
      }
      const changedIds = new Set();
      for (const [id, rec] of tasks) if (before.get(id) !== rec) changedIds.add(id);
      for (const id of before.keys()) if (!tasks.has(id)) changedIds.add(id);
      if (changedIds.size) onChange({ collection: "tasksDb", changedIds, revision: rev });
      return { changedIds, revision: rev };
    },
    async compact({ olderThanDays = 30 } = {}) {
      const cutoff = Date.now() - Math.max(1, Number(olderThanDays) || 30) * 864e5;
      const root = folderOf("tasksDb");
      const oldFiles = [], events = [];
      for (const [f, entry] of fileCache) {
        if (!f.endsWith(".jsonl")) continue;
        if (entry.events.length && entry.events.every(e => (Date.parse(e.at) || 0) < cutoff)) {
          oldFiles.push(f);
          events.push(...entry.events);
        }
      }
      if (!oldFiles.length) return { packedFiles: 0, keptEvents: 0 };
      const folded = [...foldTaskEvents(events).values()].map(rec => ({ eventId: makeUuid(), op: "update", id: rec.id, at: rec.updatedAt, actor: rec.createdBy, device: rec.device, patch: rec }));
      const packPath = `${root}/packs/${makeUuid()}.json`;
      await atomicWriteFile(adapter, packPath, `${JSON.stringify({ schema: TASK_DB_SCHEMA, events: folded })}\n`);
      for (const f of oldFiles) {
        await adapter.remove?.(f).catch(() => {});
        fileCache.delete(f);
      }
      await readOneFile(packPath);
      refoldAll();
      rev += 1;
      return { packedFiles: oldFiles.length, keptEvents: folded.length };
    },
    dispose() {
      disposed = true;
      fileCache.clear();
      tasks.clear();
      docMeta.clear();
      byNoteIdx.clear();
      byStatusIdx.clear();
      void cacheFile;
    },
  };
}

module.exports = {
  TASK_DB_SCHEMA,
  TASK_STATUSES,
  TASK_PRIORITIES,
  TASK_EVENT_OPS,
  createUnifiedStore,
  normalizeTaskRecord,
  foldTaskEvents,
  foldDocMetaEvents,
  migrateMarkdownTasks,
  parseTaskJsonl,
  serializeTaskEvent,
  atomicWriteFile,
  statMtimeMs,
};
