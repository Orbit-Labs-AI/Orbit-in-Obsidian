"use strict";

const { place, monthOf } = require("../../orbit-collab-core/store-layout");
const { parsePersonalTasks, isPersonalTaskPath, BEGIN, END } = require("../../orbit-core/collab/personal-tasks");
const { t } = require("../../orbit-core/runtime/i18n");

const TASK_DB_SCHEMA = 1;
const ORBIT_SHARED = Symbol.for("orbit.shared.v1");
const STATUS_TO_DB = Object.freeze({
  backlog: "todo", todo: "todo", "in-progress": "doing", doing: "doing",
  "in-review": "in-review", done: "done", canceled: "cancelled", cancelled: "cancelled",
});
const STATUS_FROM_DB = Object.freeze({
  todo: "todo", doing: "in-progress", "in-review": "in-review", done: "done", cancelled: "canceled",
});
const MIGRATED_BANNER = [
  BEGIN,
  "> [!info] 任务已迁移至结构化看板数据库，请在 [Orbit 看板](obsidian://orbit-board?tab=tasks) 中查看和编辑。",
  END,
].join("\n");

function tasksDbRoot() {
  try { return place("tasksDb"); } catch { return `${place("tasks")}-db`; }
}

const cleanToken = (v, fb) => String(v || "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || fb;

function toDbTask(item, sourcePath) {
  const d = item.data || {}, assignees = Array.isArray(d.assignees) ? [...d.assignees] : (d.assignee ? [d.assignee] : []);
  const labels = Array.isArray(d.labels) ? [...d.labels] : [], body = item.body || d.description || "";
  return {
    schema: TASK_DB_SCHEMA, id: d.id, title: d.title || "", body, description: body,
    status: STATUS_TO_DB[d.status] || "todo", boardStatus: d.status || "todo", priority: d.priority || "none",
    due: d.due || "", tags: labels, labels, note: d.note || "", parentId: d.parentId || "",
    relatedIds: Array.isArray(d.related) ? [...d.related] : [], related: Array.isArray(d.related) ? [...d.related] : [],
    blockedBy: Array.isArray(d.blockedBy) ? [...d.blockedBy] : [], links: Array.isArray(d.links) ? [...d.links] : [],
    assignees, owner: d.owner || "", project: d.project || "", cycle: d.cycle || "",
    sourceId: d.sourceId || "", decisionId: d.decisionId || "", permission: d.permission || "team",
    rank: Number.isFinite(d.rank) ? d.rank : 1024, archived: Boolean(d.archived), deleted: false,
    createdBy: d.owner || "", createdAt: d.createdAt || "", updatedAt: d.updatedAt || d.createdAt || "", completedAt: "",
    source: { kind: "migrated-md", path: sourcePath || "", line: -1, ref: "" }, rev: 1,
  };
}

function fromDbTask(r) {
  const assignees = Array.isArray(r.assignees) ? r.assignees : [];
  return {
    id: r.id, kind: "task", heads: [String(r.updatedAt || r.createdAt || "db")], conflicts: {}, assignees,
    source: { managed: true, db: true, path: r.source?.path || r.legacySource || "" },
    values: {
      title: r.title || "", description: r.body || r.description || "",
      status: r.boardStatus || STATUS_FROM_DB[r.status] || "todo", assignee: assignees[0] || "",
      priority: r.priority || "none", labels: Array.isArray(r.tags) ? r.tags : (Array.isArray(r.labels) ? r.labels : []),
      project: r.project || "", cycle: r.cycle || "", due: r.due || "", note: r.note || "",
      links: Array.isArray(r.links) ? r.links : [], decisionId: r.decisionId || "",
      blockedBy: Array.isArray(r.blockedBy) ? r.blockedBy : [],
      related: Array.isArray(r.relatedIds) ? r.relatedIds : (Array.isArray(r.related) ? r.related : []),
      rank: Number.isFinite(r.rank) ? r.rank : 1024, archived: Boolean(r.archived),
      parentId: r.parentId || "", permission: r.permission || "team", owner: r.owner || "", createdAt: r.createdAt || "",
    },
  };
}

async function listJsonl(adapter, root) {
  if (typeof adapter?.list !== "function") return [];
  const out = [], queue = [root];
  while (queue.length) {
    let listed;
    try { listed = await adapter.list(queue.pop()); } catch { continue; }
    for (const f of listed?.folders || []) queue.push(f);
    for (const f of listed?.files || []) if (f.endsWith(".jsonl")) out.push(f);
  }
  return out.sort();
}

async function readDbRecords(app, api) {
  const store = app?.[ORBIT_SHARED]?.unifiedStore || api?.unifiedStore || null;
  if (store && typeof store.list === "function") {
    try {
      if (typeof store.load === "function") await store.load();
      return { store, records: store.list() || [] };
    } catch {}
  }
  const adapter = app?.vault?.adapter, byId = new Map();
  for (const file of await listJsonl(adapter, tasksDbRoot())) {
    let raw = "";
    try { raw = await adapter.read(file); } catch { continue; }
    for (const line of String(raw || "").split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const ev = JSON.parse(line), rec = ev.record || ev.patch;
        if (!rec?.id) continue;
        if (ev.op === "delete") byId.delete(rec.id);
        else byId.set(rec.id, { ...(byId.get(rec.id) || {}), ...rec });
      } catch {}
    }
  }
  return { store: null, records: [...byId.values()] };
}

async function ensureFolder(adapter, folder) {
  let cur = "";
  for (const part of String(folder || "").split("/").filter(Boolean)) {
    cur = cur ? `${cur}/${part}` : part;
    if (typeof adapter.exists === "function" && await adapter.exists(cur)) continue;
    try { await adapter.mkdir(cur); } catch {}
  }
}

function replaceManagedRegion(raw) {
  const start = raw.indexOf(BEGIN), end = raw.indexOf(END);
  if (start < 0 || end < start) return null;
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  return raw.slice(0, start) + MIGRATED_BANNER.replace(/\n/g, eol) + raw.slice(end + END.length);
}

async function migratePersonalTasks(app, api, { dryRun = true, rewriteSources = false, actor = "", device = "board" } = {}) {
  const vault = app?.vault, adapter = vault?.adapter;
  if (typeof vault?.getMarkdownFiles !== "function") {
    return { dryRun, storePath: tasksDbRoot(), files: [], totalTasks: 0, newTasks: 0, existingTasks: 0, preservedNotes: 0, tasks: [] };
  }
  const resolvedActor = cleanToken(actor || api?.getActor?.() || "member", "member");
  const resolvedDevice = cleanToken(device, "board");
  const { store, records } = await readDbRecords(app, api);
  const existingIds = new Set(records.map(r => r.id)), tasks = [], fileReports = [], errors = [];
  let newTasks = 0, existingTasks = 0, preservedNotes = 0;
  for (const file of vault.getMarkdownFiles().filter(f => isPersonalTaskPath(f.path))) {
    let raw = "";
    try { raw = await vault.read(file); } catch { continue; }
    let parsed = null;
    try { parsed = parsePersonalTasks(raw); } catch (err) { errors.push({ path: file.path, error: err instanceof Error ? err.message : String(err) }); continue; }
    if (!parsed?.tasks?.length) continue;
    const before = raw.slice(0, Math.max(0, raw.indexOf(BEGIN))).trim();
    const afterIdx = raw.indexOf(END), after = afterIdx >= 0 ? raw.slice(afterIdx + END.length).trim() : "";
    const hasProse = Boolean(before || after);
    if (hasProse) preservedNotes += 1;
    let added = 0;
    for (const item of parsed.tasks) {
      const rec = toDbTask(item, file.path);
      tasks.push(rec);
      if (existingIds.has(rec.id)) existingTasks += 1;
      else { existingIds.add(rec.id); newTasks += 1; added += 1; }
    }
    fileReports.push({ path: file.path, total: parsed.tasks.length, added, hasProse });
    if (!dryRun && rewriteSources) {
      const next = replaceManagedRegion(raw);
      if (next !== null && next !== raw) await vault.modify(file, next);
    }
  }
  const prevSet = new Set(records.map(r => r.id)), pending = tasks.filter(task => !prevSet.has(task.id));
  const now = new Date().toISOString(), month = typeof monthOf === "function" ? monthOf(now) : now.slice(0, 7);
  const shardPath = `${tasksDbRoot()}/${month}/${resolvedActor}--${resolvedDevice}.jsonl`;
  if (!dryRun && pending.length) {
    if (typeof store?.upsert === "function") {
      for (const rec of pending) await store.upsert(rec, { op: "migrate", actor: resolvedActor, device: resolvedDevice });
    } else if (typeof adapter?.write === "function") {
      await ensureFolder(adapter, shardPath.slice(0, shardPath.lastIndexOf("/")));
      let prev = "";
      if (typeof adapter.exists === "function" && await adapter.exists(shardPath)) {
        try { prev = await adapter.read(shardPath); } catch { prev = ""; }
      }
      const lines = pending.map(rec => JSON.stringify({ schema: TASK_DB_SCHEMA, op: "migrate", at: now, actor: resolvedActor, device: resolvedDevice, record: rec }));
      await adapter.write(shardPath, `${prev}${prev && !prev.endsWith("\n") ? "\n" : ""}${lines.join("\n")}\n`);
    }
  }
  return { dryRun, storePath: shardPath, files: fileReports, errors, totalTasks: tasks.length, newTasks, existingTasks, preservedNotes, tasks };
}

function openMigrateModal(plugin, view) {
  const { BoardModal, kitButton } = require("./modals");
  const { element } = require("./ui");
  class MigrateTasksModal extends BoardModal {
    async onOpen() {
      this.mount("Migrate personal tasks to database", "narrow");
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
        void this.attempt("Migrate personal tasks to database", async () => {
          const res = await plugin.migrateTasksToDb({ dryRun: false });
          view?.showStatus?.(t("Migrated {count} tasks to the structured database.", { count: res.newTasks }), "info");
          this.close();
        }, run);
      }, { mods: ["primary"] });
      run.disabled = !preview.newTasks;
      this.showError = msg => this.setStatus(this.banner, msg, "error");
    }
  }
  new MigrateTasksModal(plugin).open();
}

module.exports = { TASK_DB_SCHEMA, tasksDbRoot, toDbTask, fromDbTask, readDbRecords, migratePersonalTasks, openMigrateModal };
