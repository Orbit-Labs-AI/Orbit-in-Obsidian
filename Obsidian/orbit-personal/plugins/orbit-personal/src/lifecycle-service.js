"use strict";
const { TFile, TFolder } = require("obsidian");
const { place, inStore, within, ensureFolder } = require("../../../core/store-layout");
const { newId } = require("../../../core/constants");
const { t } = require("../../../../orbit-core/runtime/i18n");

const EVENT = "orbit-lifecycle:changed";
const OPS_KEY = "lifecycle-ops";
const WIKI_LINK = /!?\[\[([^\]|#\r\n]+)(?:#[^\]|\r\n]*)?(?:\|[^\]\r\n]*)?\]\]/g;
const MD_LINK = /!?\[[^\]]*\]\(([^)\r\n]+)\)/g;
const hidden = p => String(p || "").split("/").some(s => s.startsWith("."));
const isArchivePath = p => String(p || "").split("/").some(s => s.toLowerCase() === "archive");
const monthStamp = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

function safeDestFolder(raw) {
  if (raw === undefined || raw === null || raw === "") return "";
  if (typeof raw !== "string") throw new Error(t("Invalid archive folder path."));
  const trimmed = raw.replace(/\\/g, "/").trim();
  if (!trimmed || trimmed.startsWith("/") || trimmed.includes("\0")) throw new Error(t("Invalid archive folder path."));
  const norm = trimmed.replace(/\/+$/, "");
  if (!norm) throw new Error(t("Invalid archive folder path."));
  const segs = norm.split("/");
  if (segs.some(s => !s || s === "." || s === ".." || s.startsWith("."))) throw new Error(t("Invalid archive folder path."));
  if (inStore(norm) || inStore(`${norm}/x`)) throw new Error(t("Invalid archive folder path."));
  return norm;
}

function resolveRelativePath(fromPath, rel) {
  const base = fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/")).split("/") : [];
  for (const seg of String(rel || "").replace(/\\/g, "/").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") base.pop();
    else base.push(seg);
  }
  return base.join("/");
}

function extractTargets(raw) {
  const out = new Set();
  const text = String(raw || "").replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`/g, "");
  for (const m of text.matchAll(WIKI_LINK)) out.add(m[1].trim());
  for (const m of text.matchAll(MD_LINK)) {
    const dest = m[1].trim().replace(/^<|>$/g, "").split(/\s+/)[0];
    if (dest && !/^[a-z][a-z0-9+.-]*:/i.test(dest)) {
      try { out.add(decodeURIComponent(dest.split("#")[0])); } catch { out.add(dest.split("#")[0]); }
    }
  }
  return [...out];
}

class LifecycleService {
  constructor(plugin) {
    Object.assign(this, { plugin, app: plugin.app, ops: new Map(), manifest: { schema: 1, updatedAt: "", assets: [] }, loaded: false, timer: null, queue: Promise.resolve(), disposed: false });
  }
  get vault() { return this.app.vault; }
  get adapter() { return this.vault.adapter; }
  enqueue(op) { const run = this.queue.then(op); this.queue = run.catch(() => {}); return run; }
  opsPath() { return `${place("state")}/${OPS_KEY}.json`; }
  async ensureLoaded() {
    if (this.loaded) return;
    this.loaded = true;
    await this.loadOps();
    await this.loadManifest();
  }
  async loadManifest() {
    try {
      if (!await this.adapter.exists(place("attachments"))) return;
      const raw = JSON.parse(await this.adapter.read(place("attachments")));
      if (raw && raw.schema === 1 && Array.isArray(raw.assets)) {
        this.manifest = {
          schema: 1,
          updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
          assets: raw.assets.filter(a => a && typeof a.path === "string"),
        };
      }
    } catch {}
  }
  async start() {
    await this.ensureLoaded();
    if (typeof this.vault?.on === "function") {
      const bump = (f, old) => {
        if (this.disposed) return;
        const paths = [f?.path, old].filter(p => typeof p === "string" && p && !inStore(p) && !hidden(p));
        if (paths.length) this.scheduleRegistry();
      };
      for (const ev of ["create", "modify", "delete", "rename"]) this.plugin.registerEvent?.(this.vault.on(ev, (f, old) => bump(f, ev === "rename" ? old : null)));
    }
    if (typeof this.app.metadataCache?.on === "function") {
      this.plugin.registerEvent?.(this.app.metadataCache.on("resolved", () => {
        if (!this.disposed) this.scheduleRegistry();
      }));
    }
    this.scheduleRegistry(2000);
  }
  scheduleRegistry(delay = 1500) {
    if (this.disposed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.scanAttachments().catch(() => {}); }, delay);
  }
  async loadOps() {
    try {
      if (!await this.adapter.exists(this.opsPath())) return;
      const list = JSON.parse(await this.adapter.read(this.opsPath()));
      if (Array.isArray(list)) for (const op of list.slice(-100)) if (op?.id) this.ops.set(op.id, op);
    } catch {}
  }
  async saveOps() {
    await ensureFolder(this.vault, place("state"));
    await this.adapter.write(this.opsPath(), `${JSON.stringify([...this.ops.values()].slice(-100), null, 2)}\n`);
  }
  expandPaths(paths) {
    const list = Array.isArray(paths) ? paths : [paths];
    const files = new Set();
    for (const p of list) {
      if (typeof p !== "string" || !p || inStore(p) || hidden(p)) continue;
      const af = this.vault.getAbstractFileByPath(p);
      if (af instanceof TFile) files.add(af.path);
      else if (af instanceof TFolder) {
        const walk = folder => {
          for (const child of folder.children || []) {
            if (child instanceof TFile && !inStore(child.path) && !hidden(child.path)) files.add(child.path);
            else if (child instanceof TFolder) walk(child);
          }
        };
        walk(af);
      }
    }
    return [...files].sort();
  }
  async resolveBacklinks(targetSet) {
    const backlinks = [];
    const resolved = this.app.metadataCache?.resolvedLinks;
    if (resolved && Object.keys(resolved).length) {
      for (const [src, links] of Object.entries(resolved)) {
        if (targetSet.has(src) || inStore(src)) continue;
        for (const dst of Object.keys(links || {})) if (targetSet.has(dst)) backlinks.push({ from: src, to: dst });
      }
      return backlinks;
    }
    const stems = new Map();
    for (const p of targetSet) {
      const name = p.split("/").at(-1);
      stems.set(name, p);
      stems.set(name.replace(/\.md$/i, ""), p);
      stems.set(p, p);
      }
    const seen = new Set();
    for (const f of this.vault.getMarkdownFiles?.() || []) {
      if (targetSet.has(f.path) || inStore(f.path)) continue;
      const raw = await this.vault.cachedRead(f).catch(() => "");
      for (const target of extractTargets(raw)) {
        const hit = stems.get(target) || stems.get(`${target}.md`);
        const key = hit ? `${f.path}\0${hit}` : "";
        if (hit && !seen.has(key)) { seen.add(key); backlinks.push({ from: f.path, to: hit }); }
      }
    }
    return backlinks;
  }
  async impact({ action = "archive", paths = [] } = {}) {
    await this.ensureLoaded();
    if (!this.manifest.updatedAt) await this.scanAttachmentsInternal();
    const targets = this.expandPaths(paths), targetSet = new Set(targets);
    const backlinks = await this.resolveBacklinks(targetSet);
    const tasks = [], choices = [], comments = [];
    const ws = this.plugin.workspaceService;
    for (const p of targets) for (const task of ws?.byNote?.(p) || []) tasks.push({ id: task.id, title: task.values.title, path: p });
    const cs = this.plugin.choiceService;
    for (const c of cs?.list?.() || []) if ((c.links?.notes || []).some(n => targetSet.has(n))) choices.push({ id: c.id, title: c.title });
    const com = this.plugin.commentService;
    for (const r of com?.roots?.() || []) if (targetSet.has(com.pathOf(r))) comments.push({ id: r.id, path: com.pathOf(r) });
    const exclusiveAttachments = (this.manifest.assets || [])
      .filter(a => a.related_notes.length > 0 && a.related_notes.every(n => targetSet.has(n)))
      .map(a => a.path);
    return { action, targets, backlinks, tasks, choices, comments, exclusiveAttachments };
  }
  async freeArchivePath(srcPath, destFolder) {
    const base = destFolder ? destFolder.replace(/\/+$/, "") : `Archive/${monthStamp()}`;
    const name = srcPath.split("/").at(-1);
    let candidate = `${base}/${name}`;
    for (let i = 2; await this.adapter.exists(candidate) && i < 1000; i++) {
      const dot = name.lastIndexOf(".");
      candidate = dot > 0 ? `${base}/${name.slice(0, dot)}-${i}${name.slice(dot)}` : `${base}/${name}-${i}`;
    }
    return candidate;
  }
  async moveFile(file, dest) {
    const parent = dest.includes("/") ? dest.slice(0, dest.lastIndexOf("/")) : "";
    if (parent) await ensureFolder(this.vault, parent);
    if (typeof this.app.fileManager?.renameFile === "function") await this.app.fileManager.renameFile(file, dest);
    else await this.vault.rename(file, dest);
  }
  async apply({ action = "archive", paths = [], to = "", dryRun = false } = {}) {
    return this.enqueue(async () => {
      if (!["archive", "delete"].includes(action)) throw new Error(t("Unsupported lifecycle action."));
      const destFolder = action === "archive" ? safeDestFolder(to) : "";
      await this.ensureLoaded();
      const plan = await this.impact({ action, paths });
      if (dryRun || !plan.targets.length) return { ...plan, applied: false, moves: [] };
      const moves = [], archivedTasks = [], archivedChoices = [];
      for (const p of plan.targets) {
        const file = this.vault.getAbstractFileByPath(p);
        if (!(file instanceof TFile)) continue;
        if (action === "archive") {
          const dest = await this.freeArchivePath(p, destFolder);
          await this.moveFile(file, dest);
          moves.push({ from: p, to: dest });
        } else {
          if (typeof this.vault.trash === "function") await this.vault.trash(file, true);
          else await this.vault.delete(file);
          moves.push({ from: p, to: "" });
        }
      }
      for (const task of plan.tasks) {
        try {
          const rec = this.plugin.workspaceService?.get?.(task.id);
          if (rec && !rec.values.archived) {
            await this.plugin.workspaceService.updateTask(task.id, { archived: true });
            archivedTasks.push(task.id);
            }
        } catch {}
      }
      for (const c of plan.choices) {
        try { await this.plugin.choiceService?.archive?.(c.id, true); archivedChoices.push(c.id); } catch {}
      }
      const op = { id: newId(), action, at: new Date().toISOString(), moves, archivedTasks, archivedChoices };
      this.ops.set(op.id, op);
      await this.saveOps();
      await this.scanAttachmentsInternal();
      this.app.workspace?.trigger?.(EVENT, op);
      return { ...plan, applied: true, operationId: op.id, moves, archivedTasks, archivedChoices };
    });
  }
  async restore({ path = "", operationId = "", dryRun = false } = {}) {
    return this.enqueue(async () => {
      await this.ensureLoaded();
      const op = operationId
        ? this.ops.get(operationId)
        : [...this.ops.values()].reverse().find(o => o.action === "archive" && o.moves.some(m => m.from === path || m.to === path));
      if (!op || op.action !== "archive") return { restored: [], applied: false };
      if (dryRun) return { operationId: op.id, restored: op.moves.map(m => ({ from: m.to, to: m.from })), applied: false };
      const planMoves = [];
      for (const m of op.moves) {
        if (!m.to) continue;
        const file = this.vault.getAbstractFileByPath(m.to);
        if (!(file instanceof TFile)) continue;
        if (await this.adapter.exists(m.from)) throw new Error(t("Cannot restore because a file already exists at {path}.", { path: m.from }));
        planMoves.push({ file, m });
      }
      if (!planMoves.length) return { operationId: op.id, restored: [], applied: false };
      const restored = [];
      for (const { file, m } of planMoves) {
        await this.moveFile(file, m.from);
        restored.push({ from: m.to, to: m.from });
      }
      for (const tid of op.archivedTasks || []) {
        try {
          await this.plugin.workspaceService?.updateTask?.(tid, { archived: false });
        } catch {}
      }
      for (const cid of op.archivedChoices || []) { try { await this.plugin.choiceService?.archive?.(cid, false); } catch {} }
      await this.scanAttachmentsInternal();
      this.app.workspace?.trigger?.(EVENT, { restored, operationId: op.id });
      return { operationId: op.id, restored, applied: restored.length > 0 };
    });
  }
  async scanAttachmentsInternal() {
    await this.ensureLoaded();
    const allFiles = typeof this.vault.getFiles === "function" ? this.vault.getFiles() : [];
    const attachments = allFiles.filter(f => f instanceof TFile && f.extension !== "md" && !inStore(f.path) && !hidden(f.path) && !isArchivePath(f.path));
    const byPath = new Map(), nameBuckets = new Map(), refs = new Map();
    for (const a of attachments) {
      refs.set(a.path, new Set());
      byPath.set(a.path, a.path);
      const bucket = nameBuckets.get(a.name) || [];
      bucket.push(a.path);
      nameBuckets.set(a.name, bucket);
    }
    const resolved = this.app.metadataCache?.resolvedLinks;
    if (resolved && Object.keys(resolved).length) {
      for (const [src, links] of Object.entries(resolved)) {
        if (inStore(src) || isArchivePath(src)) continue;
        for (const dst of Object.keys(links || {})) if (refs.has(dst)) refs.get(dst).add(src);
      }
    } else {
      for (const md of this.vault.getMarkdownFiles?.() || []) {
        if (inStore(md.path) || isArchivePath(md.path)) continue;
        const raw = await this.vault.cachedRead(md).catch(() => "");
        for (const target of extractTargets(raw)) {
          let hit = byPath.get(target) || byPath.get(resolveRelativePath(md.path, target)) || "";
          if (!hit && !target.includes("/")) {
            const bucket = nameBuckets.get(target);
            if (bucket && bucket.length === 1) hit = bucket[0];
          }
          if (hit && refs.has(hit)) refs.get(hit).add(md.path);
        }
      }
    }
    const prevByPath = new Map((this.manifest.assets || []).map(a => [a.path, a]));
    const assets = attachments.map(a => {
      const prev = prevByPath.get(a.path);
      const names = [...new Set([...(prev?.original_names || []), a.name])];
      return { path: a.path, original_names: names, related_notes: [...(refs.get(a.path) || [])].sort(), bytes: a.stat?.size || 0 };
    }).sort((a, b) => a.path.localeCompare(b.path));
    this.manifest = { schema: 1, updatedAt: new Date().toISOString(), assets };
    await ensureFolder(this.vault, place("data"));
    await this.adapter.write(place("attachments"), `${JSON.stringify(this.manifest, null, 2)}\n`);
    return this.manifest;
  }
  scanAttachments() { return this.enqueue(() => this.scanAttachmentsInternal()); }
  async collectOrphans({ dryRun = true } = {}) {
    return this.enqueue(async () => {
      await this.ensureLoaded();
      const m = await this.scanAttachmentsInternal();
      const orphans = m.assets.filter(a => a.related_notes.length === 0).map(a => a.path);
      if (dryRun) return { orphans, archived: [], dryRun: true };
      const archived = [];
      for (const p of orphans) {
        const f = this.vault.getAbstractFileByPath(p);
        if (!(f instanceof TFile)) continue;
        const dest = await this.freeArchivePath(p, `Archive/Attachments/${monthStamp()}`);
        await this.moveFile(f, dest);
        archived.push({ from: p, to: dest });
      }
      let operationId = "";
      if (archived.length) {
        const op = { id: newId(), action: "archive", at: new Date().toISOString(), moves: archived, archivedTasks: [], archivedChoices: [] };
        this.ops.set(op.id, op);
        await this.saveOps();
        operationId = op.id;
        this.app.workspace?.trigger?.(EVENT, op);
      }
      await this.scanAttachmentsInternal();
      return { orphans, archived, dryRun: false, ...(operationId ? { operationId } : {}) };
    });
  }
  async health() {
    await this.ensureLoaded();
    if (!this.manifest.updatedAt) await this.scanAttachments();
    const assets = this.manifest.assets || [];
    const orphans = assets.filter(a => a.related_notes.length === 0).length;
    return { attachments: assets.length, orphans, operations: this.ops.size, updatedAt: this.manifest.updatedAt };
  }
  async request(op, args = {}) {
    const paths = args.paths || (args.path ? [args.path] : []);
    switch (op) {
      case "lifecycle.impact": return this.impact({ ...args, paths });
      case "lifecycle.scan": case "document.attachments": return this.scanAttachments();
      case "lifecycle.collect": return this.collectOrphans({ dryRun: args.dryRun !== false });
      case "lifecycle.health": case "document.health": return this.health();
      case "lifecycle.archive": case "document.archive": return this.apply({ action: "archive", paths, to: args.to || "", dryRun: args.dryRun === true });
      case "document.delete": return this.apply({ action: "delete", paths, dryRun: args.dryRun === true });
      case "lifecycle.restore": case "document.restore": return this.restore({ path: args.path || "", operationId: args.operationId || "", dryRun: args.dryRun === true });
      default: throw new Error(t("Unknown request operation."));
    }
  }
  dispose() { this.disposed = true; clearTimeout(this.timer); this.timer = null; }
}
module.exports = { LifecycleService, extractTargets };
