"use strict";

const { place, monthOf } = require("../../orbit-collab-core/store-layout");
const { parsePersonalTasks, isPersonalTaskPath, BEGIN, END } = require("../../orbit-core/collab/personal-tasks");
const { t } = require("../../orbit-core/runtime/i18n");

const TASK_DB_SCHEMA = 1;
const ORBIT_SHARED = Symbol.for("orbit.shared.v1");
const TO_DB = { backlog: "todo", todo: "todo", "in-progress": "doing", doing: "doing", "in-review": "in-review", done: "done", canceled: "cancelled", cancelled: "cancelled" };
const FROM_DB = { todo: "todo", doing: "in-progress", "in-review": "in-review", done: "done", cancelled: "canceled" };
const BANNER = `${BEGIN}\n> [!info] 任务已迁移至结构化看板数据库，请在 [Orbit 看板](obsidian://orbit-board?tab=tasks) 中查看和编辑。\n${END}`;
const arr = v => Array.isArray(v) ? [...v] : [];
const token = (v, fb) => String(v || "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || fb;
const tasksDbRoot = () => { try { return place("tasksDb"); } catch { return `${place("tasks")}-db`; } };

function toDbTask(item, sourcePath) {
  const d = item.data || {}, assignees = Array.isArray(d.assignees) ? [...d.assignees] : (d.assignee ? [d.assignee] : []);
  const labels = arr(d.labels), related = arr(d.related), body = item.body || d.description || "";
  return {
    schema: TASK_DB_SCHEMA, id: d.id, title: d.title || "", body, description: body,
    status: TO_DB[d.status] || "todo", boardStatus: d.status || "todo", priority: d.priority || "none",
    due: d.due || "", tags: labels, labels, note: d.note || "", parentId: d.parentId || "",
    relatedIds: related, related, blockedBy: arr(d.blockedBy), links: arr(d.links),
    assignees, owner: d.owner || "", project: d.project || "", cycle: d.cycle || "",
    sourceId: d.sourceId || "", decisionId: d.decisionId || "", permission: d.permission || "team",
    rank: Number.isFinite(d.rank) ? d.rank : 1024, archived: Boolean(d.archived), deleted: false,
    createdBy: d.owner || "", createdAt: d.createdAt || "", updatedAt: d.updatedAt || d.createdAt || "",
    completedAt: "", source: { kind: "migrated-md", path: sourcePath || "", line: -1, ref: "" }, rev: 1,
  };
}

function fromDbTask(r) {
  const assignees = arr(r.assignees);
  return {
    id: r.id, kind: "task", heads: [String(r.updatedAt || r.createdAt || "db")], conflicts: {}, assignees,
    source: { managed: true, db: true, path: r.source?.path || r.legacySource || "" },
    values: {
      title: r.title || "", description: r.body || r.description || "",
      status: r.boardStatus || FROM_DB[r.status] || "todo", assignee: assignees[0] || "",
      priority: r.priority || "none", labels: arr(r.tags || r.labels), project: r.project || "",
      cycle: r.cycle || "", due: r.due || "", note: r.note || "", links: arr(r.links),
      decisionId: r.decisionId || "", blockedBy: arr(r.blockedBy), related: arr(r.relatedIds || r.related),
      rank: Number.isFinite(r.rank) ? r.rank : 1024, archived: Boolean(r.archived),
      parentId: r.parentId || "", permission: r.permission || "team", owner: r.owner || "", createdAt: r.createdAt || "",
    },
  };
}

async function readDbRecords(app, api) {
  const store = app?.[ORBIT_SHARED]?.unifiedStore || api?.unifiedStore || null;
  if (typeof store?.list === "function") {
    try { await store.load?.(); return { store, records: store.list() || [] }; } catch {}
  }
  const adapter = app?.vault?.adapter, byId = new Map(), files = [], queue = typeof adapter?.list === "function" ? [tasksDbRoot()] : [];
  while (queue.length) {
    let listed;
    try { listed = await adapter.list(queue.pop()); } catch { continue; }
    queue.push(...(listed?.folders || []));
    files.push(...(listed?.files || []).filter(f => f.endsWith(".jsonl")));
  }
  for (const file of files.sort()) {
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

async function migratePersonalTasks(app, api, { dryRun = true, rewriteSources = false, actor = "", device = "board" } = {}) {
  const vault = app?.vault, adapter = vault?.adapter;
  if (typeof vault?.getMarkdownFiles !== "function") {
    return { dryRun, storePath: tasksDbRoot(), files: [], totalTasks: 0, newTasks: 0, existingTasks: 0, preservedNotes: 0, tasks: [] };
  }
  const who = token(actor || api?.getActor?.() || "member", "member"), dev = token(device, "board");
  const { store, records } = await readDbRecords(app, api);
  const existing = new Set(records.map(r => r.id)), tasks = [], files = [], errors = [];
  let newTasks = 0, existingTasks = 0, preservedNotes = 0;
  for (const file of vault.getMarkdownFiles().filter(f => isPersonalTaskPath(f.path))) {
    let raw = "", parsed = null;
    try { raw = await vault.read(file); } catch { continue; }
    try { parsed = parsePersonalTasks(raw); } catch (e) { errors.push({ path: file.path, error: e instanceof Error ? e.message : String(e) }); continue; }
    if (!parsed?.tasks?.length) continue;
    const start = raw.indexOf(BEGIN), end = raw.indexOf(END);
    const hasProse = Boolean(raw.slice(0, Math.max(0, start)).trim() || (end >= 0 ? raw.slice(end + END.length).trim() : ""));
    if (hasProse) preservedNotes += 1;
    let added = 0;
    for (const item of parsed.tasks) {
      const rec = toDbTask(item, file.path);
      tasks.push(rec);
      if (existing.has(rec.id)) existingTasks += 1;
      else { existing.add(rec.id); newTasks += 1; added += 1; }
    }
    files.push({ path: file.path, total: parsed.tasks.length, added, hasProse });
    if (!dryRun && rewriteSources && start >= 0 && end >= start) {
      const eol = raw.includes("\r\n") ? "\r\n" : "\n";
      const next = raw.slice(0, start) + BANNER.replace(/\n/g, eol) + raw.slice(end + END.length);
      if (next !== raw) await vault.modify(file, next);
    }
  }
  const prevSet = new Set(records.map(r => r.id)), pending = tasks.filter(x => !prevSet.has(x.id));
  const now = new Date().toISOString(), month = typeof monthOf === "function" ? monthOf(now) : now.slice(0, 7);
  const shardPath = `${tasksDbRoot()}/${month}/${who}--${dev}.jsonl`;
  if (!dryRun && pending.length) {
    if (typeof store?.upsert === "function") {
      for (const rec of pending) await store.upsert(rec, { op: "migrate", actor: who, device: dev });
    } else if (typeof adapter?.write === "function") {
      let dir = "";
      for (const p of shardPath.slice(0, shardPath.lastIndexOf("/")).split("/").filter(Boolean)) {
        dir = dir ? `${dir}/${p}` : p;
        if (!(await adapter.exists?.(dir))) try { await adapter.mkdir(dir); } catch {}
      }
      const prev = await adapter.exists?.(shardPath) ? await adapter.read(shardPath).catch(() => "") : "";
      const lines = pending.map(record => JSON.stringify({ schema: TASK_DB_SCHEMA, op: "migrate", at: now, actor: who, device: dev, record }));
      await adapter.write(shardPath, `${prev}${prev && !prev.endsWith("\n") ? "\n" : ""}${lines.join("\n")}\n`);
    }
  }
  return { dryRun, storePath: shardPath, files, errors, totalTasks: tasks.length, newTasks, existingTasks, preservedNotes, tasks };
}

function openMigrateModal(plugin, view) {
  const { BoardModal, kitButton } = require("./modals"), { element } = require("./ui");
  new (class extends BoardModal {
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
  })(plugin).open();
}

module.exports = { TASK_DB_SCHEMA, tasksDbRoot, toDbTask, fromDbTask, readDbRecords, migratePersonalTasks, openMigrateModal };
