"use strict";

const { place, monthOf } = require("../../orbit-collab-core/store-layout");
const { parsePersonalTasks, isPersonalTaskPath, BEGIN, END } = require("../../orbit-core/collab/personal-tasks");
const { t } = require("../../orbit-core/runtime/i18n");

const TASK_DB_SCHEMA = 1;
const ORBIT_SHARED = Symbol.for("orbit.shared.v1");
const SHARD_LOCKS = new Map();
let tmpSeq = 0;
const TO_DB = { "in-progress": "doing", doing: "doing", "in-review": "in-review", done: "done", canceled: "cancelled", cancelled: "cancelled" };
const FROM_DB = { doing: "in-progress", "in-review": "in-review", done: "done", cancelled: "canceled" };
const BANNER = `${BEGIN}\n> [!info] 任务已迁移至结构化看板数据库，请在 [Orbit 看板](obsidian://orbit-board?tab=tasks) 中查看和编辑。\n${END}`;
const str = v => v || "";
const arr = v => Array.isArray(v) ? [...v] : [];
const rankOf = v => Number.isFinite(v) ? v : 1024;
const token = (v, fb) => String(v || "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || fb;
const tasksDbRoot = () => { try { return place("tasksDb"); } catch { return `${place("tasks")}-db`; } };
const withShardLock = (key, fn) => {
  const prev = SHARD_LOCKS.get(key) || Promise.resolve(), next = prev.then(fn, fn);
  const done = () => { if (SHARD_LOCKS.get(key) === tail) SHARD_LOCKS.delete(key); };
  const tail = next.then(done, done);
  SHARD_LOCKS.set(key, tail);
  return next;
};

function toDbTask(item, sourcePath) {
  const d = item.data || {}, assignees = Array.isArray(d.assignees) ? [...d.assignees] : (d.assignee ? [d.assignee] : []);
  const labels = arr(d.labels), related = arr(d.related), body = str(item.body || d.description), createdAt = str(d.createdAt);
  return {
    schema: TASK_DB_SCHEMA, id: d.id, title: str(d.title), body, description: body,
    status: TO_DB[d.status] || "todo", boardStatus: d.status || "todo", priority: d.priority || "none",
    due: str(d.due), tags: labels, labels, note: str(d.note), parentId: str(d.parentId),
    relatedIds: related, related, blockedBy: arr(d.blockedBy), links: arr(d.links),
    assignees, owner: str(d.owner), project: str(d.project), cycle: str(d.cycle),
    sourceId: str(d.sourceId), decisionId: str(d.decisionId), permission: d.permission || "team",
    rank: rankOf(d.rank), archived: Boolean(d.archived), deleted: false,
    createdBy: str(d.owner), createdAt, updatedAt: str(d.updatedAt || createdAt),
    completedAt: "", source: { kind: "migrated-md", path: str(sourcePath), line: -1, ref: "" }, rev: 1,
  };
}

function fromDbTask(r) {
  const assignees = arr(r.assignees);
  return {
    id: r.id, kind: "task", heads: [String(r.updatedAt || r.createdAt || "db")], conflicts: {}, assignees,
    source: { managed: true, db: true, path: str(r.source?.path || r.legacySource) },
    values: {
      title: str(r.title), description: str(r.body || r.description),
      status: r.boardStatus || FROM_DB[r.status] || "todo", assignee: str(assignees[0]),
      priority: r.priority || "none", labels: arr(r.tags || r.labels), project: str(r.project),
      cycle: str(r.cycle), due: str(r.due), note: str(r.note), links: arr(r.links),
      decisionId: str(r.decisionId), blockedBy: arr(r.blockedBy), related: arr(r.relatedIds || r.related),
      rank: rankOf(r.rank), archived: Boolean(r.archived),
      parentId: str(r.parentId), permission: r.permission || "team", owner: str(r.owner), createdAt: str(r.createdAt),
    },
  };
}

async function readDbRecords(app, api) {
  const store = app?.[ORBIT_SHARED]?.unifiedStore || api?.unifiedStore || null;
  if (typeof store?.list === "function") {
    try { await store.load?.(); return { store, records: store.list() || [] }; } catch {}
  }
  const adapter = app?.vault?.adapter, byId = new Map(), files = [], events = [], queue = typeof adapter?.list === "function" ? [tasksDbRoot()] : [];
  while (queue.length) {
    let listed;
    try { listed = await adapter.list(queue.pop()); } catch { continue; }
    queue.push(...(listed?.folders || []));
    files.push(...(listed?.files || []).filter(f => f.endsWith(".jsonl")));
  }
  for (const file of files.sort()) {
    let raw = "";
    try { raw = await adapter.read(file); } catch { continue; }
    const lines = String(raw || "").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      try {
        const ev = JSON.parse(line), rec = ev.record || ev.patch || null, id = rec?.id || ev.id;
        if (!id) continue;
        events.push({ ev, rec, id, ts: Date.parse(ev.at || rec?.updatedAt || rec?.createdAt || "") || 0, rev: Number(ev.rev ?? rec?.rev) || 0, file, line: i });
      } catch {}
    }
  }
  events.sort((a, b) => a.ts - b.ts || a.rev - b.rev || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  for (const { ev, rec, id } of events) {
    if (ev.op === "delete" || rec?.deleted === true) byId.delete(id);
    else byId.set(id, { ...(byId.get(id) || {}), ...rec, id });
  }
  return { store: null, records: [...byId.values()] };
}

async function migratePersonalTasks(app, api, { dryRun = true, rewriteSources = false, actor = "", device = "board" } = {}) {
  const vault = app?.vault, adapter = vault?.adapter;
  if (typeof vault?.getMarkdownFiles !== "function") {
    return { dryRun, storePath: tasksDbRoot(), files: [], totalTasks: 0, newTasks: 0, existingTasks: 0, preservedNotes: 0, tasks: [] };
  }
  const who = token(actor || api?.getActor?.() || "member", "member"), dev = token(device, "board");
  const { store, records } = await readDbRecords(app, api);
  const existing = new Set(records.map(r => r.id)), tasks = [], pending = [], files = [], errors = [], rewrites = [];
  let newTasks = 0, existingTasks = 0, preservedNotes = 0;
  for (const file of vault.getMarkdownFiles().filter(f => isPersonalTaskPath(f.path))) {
    let raw = "", parsed = null;
    try { raw = await vault.read(file); } catch { continue; }
    try { parsed = parsePersonalTasks(raw); } catch (e) { errors.push({ path: file.path, error: e instanceof Error ? e.message : String(e) }); continue; }
    if (!parsed?.tasks?.length) continue;
    const start = parsed.begin?.start ?? -1, end = parsed.end?.end ?? -1;
    const hasProse = Boolean((start > 0 && raw.slice(0, start).trim()) || (end >= 0 && raw.slice(end).trim()));
    if (hasProse) preservedNotes += 1;
    let added = 0;
    for (const item of parsed.tasks) {
      const rec = toDbTask(item, file.path);
      tasks.push(rec);
      if (existing.has(rec.id)) existingTasks += 1;
      else { existing.add(rec.id); pending.push(rec); newTasks += 1; added += 1; }
    }
    files.push({ path: file.path, total: parsed.tasks.length, added, hasProse });
    if (!dryRun && rewriteSources && start >= 0 && end >= start) rewrites.push({ file, raw, start, end });
  }
  const now = new Date().toISOString(), dirPath = `${tasksDbRoot()}/${typeof monthOf === "function" ? monthOf(now) : now.slice(0, 7)}`;
  const shardPath = `${dirPath}/${who}--${dev}.jsonl`;
  if (!dryRun && pending.length) {
    const opts = { op: "migrate", actor: who, device: dev };
    if (typeof store?.upsertMany === "function") await store.upsertMany(pending, opts);
    else if (typeof store?.upsert === "function") {
      for (let i = 0; i < pending.length; i++) await store.upsert(pending[i], { ...opts, silent: i + 1 < pending.length });
    } else if (typeof adapter?.append === "function" || typeof adapter?.write === "function") {
      await withShardLock(shardPath, async () => {
        let dir = "";
        for (const p of dirPath.split("/").filter(Boolean)) {
          dir = dir ? `${dir}/${p}` : p;
          if (!(await adapter.exists?.(dir))) try { await adapter.mkdir(dir); } catch {}
        }
        const chunk = `${pending.map(record => JSON.stringify({ schema: TASK_DB_SCHEMA, ...opts, at: now, record })).join("\n")}\n`;
        if (typeof adapter.append === "function") {
          await adapter.append(shardPath, chunk);
          return;
        }
        let prev = "";
        if (!adapter.exists || await adapter.exists(shardPath)) {
          try { prev = await adapter.read(shardPath); }
          catch (err) { if (adapter.exists || err?.code !== "ENOENT") throw err; }
        }
        const body = `${prev}${prev && !prev.endsWith("\n") ? "\n" : ""}${chunk}`;
        if (typeof adapter.rename === "function") {
          const tmp = `${shardPath}.${process.pid}.${++tmpSeq}.tmp`;
          try {
            await adapter.write(tmp, body);
            await adapter.rename(tmp, shardPath);
          } catch (err) {
            try { await adapter.remove?.(tmp); } catch {}
            throw err;
          }
        } else {
          await adapter.write(shardPath, body);
        }
      });
    } else {
      throw new Error('task database writer unavailable');
    }
  }
  for (const { file, raw, start, end } of rewrites) {
    const eol = raw.includes("\r\n") ? "\r\n" : "\n";
    const trail = raw.slice(start, end).endsWith("\n") ? eol : "";
    const next = raw.slice(0, start) + BANNER.replace(/\n/g, eol) + trail + raw.slice(end);
    if (next !== raw) await vault.modify(file, next);
  }
  return { dryRun, storePath: shardPath, files, errors, totalTasks: tasks.length, newTasks, existingTasks, preservedNotes, tasks };
}

function openMigrateModal(plugin, view) {
  const { BoardModal, kitButton } = require("./modals"), { element } = require("./ui"), title = "Migrate personal tasks to database";
  new (class extends BoardModal {
    async onOpen() {
      this.mount(title, "narrow");
      this.banner = this.statusLine();
      const body = element(this.contentEl, "div", "orbit-board-dialog-form");
      const summary = element(body, "p", "orbit-board-dialog-lead", "Scanning personal task notes…");
      const preview = await migratePersonalTasks(plugin.app, plugin.provider(), { dryRun: true });
      if (this.disposed) return;
      summary.textContent = preview.totalTasks
        ? t("Found {total} personal tasks ({added} new, {existing} already in database). Handwritten notes outside managed blocks stay untouched.",
          { total: preview.totalTasks, added: preview.newTasks, existing: preview.existingTasks })
        : t("No personal task notes found to migrate.");
      const { end } = this.footer(body);
      kitButton(end, "Cancel", () => this.close(), { mods: ["quiet"] });
      const run = this.primary = kitButton(end, "Migrate now", () => {
        void this.attempt(title, async () => {
          const res = await plugin.migrateTasksToDb({ dryRun: false });
          view?.showStatus?.(t("Migrated {count} tasks to the structured database.", { count: res.newTasks }), "info");
          this.close();
        }, run);
      }, { mods: ["primary"] });
      run.disabled = !preview.newTasks;
      this.showError = msg => this.setStatus(this.banner, msg, "error");
    }
  })(plugin).open();
}

module.exports = { TASK_DB_SCHEMA, tasksDbRoot, toDbTask, fromDbTask, readDbRecords, migratePersonalTasks, openMigrateModal };
