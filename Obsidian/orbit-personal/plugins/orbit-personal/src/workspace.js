"use strict";
const { TFile } = require("obsidian");
const { digest } = require("../../../../orbit-core/markdown/markdown");
const { splitFrontmatter } = require("../../../../orbit-core/markdown/frontmatter");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { place, inStore, within, monthOf, monthFolder, stateFile, stateFileOf, ensureFolder } = require("../../../core/store-layout");
const { newId } = require("../../../core/constants");
const { STATUSES, PRIORITIES, validDueDate, taskDocumentKind, isPersonalTaskPath, parsePersonalTasks, removeBlocks, insertBlocks, quarterPageText, extractLegacyMarkdown } = require("../../../core/personal-tasks");
const { refusal } = require("../../../core/task-graph");
const { HistoryStore, observedItem, changedPair } = require("./history-store");
const boardLayout = require("./board-layout");
const { canvasData } = require("./canvas");

const SCOPE_LIMIT = 5000, MAX_NOTE_BYTES = 2 * 1048576, READ_BATCH = 32;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DEFAULT_SCOPE = Object.freeze({ schema: 1, watchedFolders: Object.freeze([]), excludedFolders: Object.freeze([]) });
const CHECKBOX_LINE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([^\]])(\]\s+)(.*)$/;
const BLOCK_ID_TAIL = /\s+\^orbit-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*$/;
const hiddenSegment = p => String(p || "").split("/").some(s => s.startsWith("."));
const normFolder = f => String(f || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
const sameHeads = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && [...a].sort().join("\0") === [...b].sort().join("\0");
const compareIso = (a, b) => (Date.parse(a || "") || 0) - (Date.parse(b || "") || 0);

function normalizeValues(raw = {}, prev = null) {
  const base = prev || {};
  const title = String(raw.title ?? base.title ?? "").replace(/[\r\n\0]+/g, " ").trim().slice(0, 300);
  if (!title) throw new Error(t("Task title is required."));
  const status = raw.status !== undefined ? raw.status : (base.status || "todo");
  if (!STATUSES.includes(status)) throw new Error("Personal task has an unsupported orbit_status.");
  const priority = raw.priority !== undefined ? raw.priority : (base.priority || "none");
  if (!PRIORITIES.includes(priority)) throw new Error("Invalid personal task priority.");
  const due = raw.due !== undefined ? String(raw.due || "").trim() : (base.due || "");
  if (!validDueDate(due)) throw new Error("Invalid personal task due.");
  const listOf = (v, fb) => Array.isArray(v) ? [...new Set(v.filter(x => typeof x === "string" && x.trim()).map(x => x.trim()))] : [...(fb || [])];
  const now = new Date().toISOString();
  return Object.freeze({
    title,
    description: raw.description !== undefined ? String(raw.description ?? "") : (base.description || ""),
    status, priority, due,
    labels: Object.freeze(listOf(raw.labels, base.labels)),
    project: raw.project !== undefined ? String(raw.project || "") : (base.project || ""),
    cycle: raw.cycle !== undefined ? String(raw.cycle || "") : (base.cycle || ""),
    parentId: raw.parentId !== undefined ? String(raw.parentId || "") : (base.parentId || ""),
    related: Object.freeze(listOf(raw.related, base.related)),
    blockedBy: Object.freeze(listOf(raw.blockedBy, base.blockedBy)),
    links: Object.freeze(listOf(raw.links, base.links)),
    note: raw.note !== undefined ? String(raw.note || "") : (base.note || ""),
    rank: raw.rank !== undefined ? Number(raw.rank) : (Number.isFinite(base.rank) ? base.rank : 0),
    archived: raw.archived !== undefined ? Boolean(raw.archived) : Boolean(base.archived),
    createdAt: base.createdAt || raw.createdAt || now,
    updatedAt: raw.updatedAt || now,
  });
}

function freezeRecord({ id, source, heads, values }) {
  return Object.freeze({ id, nativeKind: "task", source: Object.freeze({ ...source }), heads: Object.freeze([...heads]), values: Object.isFrozen(values) ? values : Object.freeze({ ...values }) });
}

class WorkspaceService {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, version: 1, scope: DEFAULT_SCOPE, scopeError: "", diagnostics: [],
      dbRecords: new Map(), vaultRecords: new Map(), records: new Map(), byNoteIndex: new Map(),
      fileCache: new Map(), quarantinedFiles: new Map(), baseline: new Map(),
      revision: 0, recordsRevision: 0, started: false, disposed: false, scanning: null,
      dirty: false, dirtyPaths: new Set(), timer: null, queue: Promise.resolve(), listCache: null,
      historyStore: new HistoryStore(plugin.app.vault.adapter, { device: () => plugin.deviceId?.(), logger: plugin.logger }),
    });
  }
  enqueue(op) {
    const run = this.queue.then(() => { if (this.disposed) throw new Error("Workspace disposed."); return op(); });
    this.queue = run.catch(() => {});
    return run;
  }
  async start() {
    if (this.started || this.disposed) return;
    await this.loadScope();
    await this.loadDb();
    await this.scan();
    if (this.disposed) return;
    this.started = true;
    const vault = this.app.vault;
    if (typeof vault?.on === "function") {
      const watch = (f, old) => {
        if (this.disposed) return;
        const paths = [f?.path, old].filter(p => typeof p === "string" && p);
        if (paths.some(p => p === place("scope"))) { void this.loadScope().then(() => this.schedule()); return; }
        if (paths.some(p => p.startsWith(`${place("tasksDb")}/`))) { void this.loadDb().then(() => this.rebuild()); return; }
        if (paths.some(p => p.endsWith(".md") && !hiddenSegment(p))) {
          for (const p of paths) this.dirtyPaths.add(p);
          this.schedule();
        }
      };
      for (const ev of ["create", "modify", "delete", "rename"]) this.plugin.registerEvent?.(vault.on(ev, (f, old) => watch(f, ev === "rename" ? old : null)));
    }
  }
  async loadScope() {
    const adapter = this.app.vault.adapter, p = place("scope");
    try {
      if (!await adapter.exists(p)) { this.scope = DEFAULT_SCOPE; this.scopeError = ""; return; }
      const raw = JSON.parse(await adapter.read(p));
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("expected an object");
      const list = key => Array.isArray(raw[key]) ? raw[key].map(normFolder).filter(Boolean) : [];
      this.scope = Object.freeze({ schema: 1, watchedFolders: Object.freeze(list("watchedFolders")), excludedFolders: Object.freeze(list("excludedFolders")) });
      this.scopeError = "";
    } catch (error) {
      this.scopeError = `The scan scope in ${p} cannot be used: ${error?.message || "bad JSON"}`;
      throw new Error(this.scopeError);
    }
  }
  async configure(patch) {
    return this.enqueue(async () => {
      const next = {
        schema: 1,
        watchedFolders: (patch.watchedFolders ?? this.scope.watchedFolders).map(normFolder).filter(Boolean),
        excludedFolders: (patch.excludedFolders ?? this.scope.excludedFolders).map(normFolder).filter(Boolean),
      };
      await ensureFolder(this.app.vault, place("data"));
      await this.app.vault.adapter.write(place("scope"), `${JSON.stringify(next, null, 2)}\n`);
      this.scope = Object.freeze({ schema: 1, watchedFolders: Object.freeze(next.watchedFolders), excludedFolders: Object.freeze(next.excludedFolders) });
      this.scopeError = "";
      this.fileCache.clear();
      await this.scanInternal();
      return { watchedFolders: [...next.watchedFolders], excludedFolders: [...next.excludedFolders] };
    });
  }
  inScope(path) {
    if (typeof path !== "string" || !path.endsWith(".md") || hiddenSegment(path)) return false;
    if (inStore(path)) return path === place("tasks") || isPersonalTaskPath(path, this.app);
    if (this.scope.excludedFolders.some(f => within(path, f))) return false;
    return !this.scope.watchedFolders.length || this.scope.watchedFolders.some(f => within(path, f));
  }
  dbFileFor(at) {
    const device = this.plugin.deviceId?.() || "local";
    const month = monthOf(at) || new Date().toISOString().slice(0, 7);
    return `${place("tasksDb")}/${month}/local--${device}.jsonl`;
  }
  async loadDb() {
    const adapter = this.app.vault.adapter, root = place("tasksDb"), events = [];
    if (await adapter.exists(root)) {
      const listing = await adapter.list(root);
      const files = [];
      for (const folder of listing.folders || []) {
        const name = folder.slice(folder.lastIndexOf("/") + 1);
        if (!monthFolder(name)) continue;
        for (const f of (await adapter.list(folder)).files || []) if (f.endsWith(".jsonl")) files.push(f);
      }
      files.sort();
      for (let i = 0; i < files.length; i += READ_BATCH) {
        const texts = await Promise.all(files.slice(i, i + READ_BATCH).map(f => adapter.read(f).catch(() => "")));
        for (const text of texts) {
          for (const line of text.split("\n")) {
            if (!line.trim()) continue;
            try { const ev = JSON.parse(line); if (ev && ev.schema === 1 && UUID.test(ev.id || "")) events.push(ev); } catch {}
          }
        }
      }
    }
    events.sort((a, b) => compareIso(a.at, b.at) || (a.rev || 0) - (b.rev || 0));
    const folded = new Map();
    for (const ev of events) {
      if (ev.op === "delete") { folded.delete(ev.id); continue; }
      const prev = folded.get(ev.id);
      try {
        const values = normalizeValues(ev.values || {}, prev?.values || null);
        folded.set(ev.id, freezeRecord({ id: ev.id, source: ev.source || { kind: "db", path: place("tasksDb"), line: -1, ref: ev.id }, heads: [String(ev.rev || 1)], values }));
      } catch {}
    }
    this.dbRecords = folded;
  }
  async appendDbEvent(ev) {
    const adapter = this.app.vault.adapter, filePath = this.dbFileFor(ev.at);
    await ensureFolder(this.app.vault, filePath.slice(0, filePath.lastIndexOf("/")));
    const line = `${JSON.stringify(ev)}\n`;
    if (!await adapter.exists(filePath)) await adapter.write(filePath, line);
    else if (typeof adapter.append === "function") await adapter.append(filePath, line);
    else await adapter.write(filePath, `${await adapter.read(filePath)}${line}`);
    return filePath;
  }
  schedule(delay = 250) {
    if (this.disposed) return;
    this.dirty = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.scan().catch(() => {}); }, delay);
  }
  async settle() {
    if (!this.dirty && !this.timer && !this.scanning) return;
    clearTimeout(this.timer); this.timer = null;
    if (this.scanning) { await this.scanning; if (!this.dirty) return; }
    if (this.dirty) await this.scan();
  }
  scan() {
    if (this.disposed) return Promise.resolve();
    if (!this.scanning) this.scanning = this.enqueue(() => this.scanInternal()).finally(() => { this.scanning = null; });
    return this.scanning;
  }
  mayHoldTasks(file) {
    if (file.path === place("tasks") || isPersonalTaskPath(file.path, this.app)) return true;
    const cache = this.app.metadataCache?.getFileCache?.(file);
    if (!cache) return null;
    if (cache.frontmatter?.orbit_kind === "document-task" || taskDocumentKind(cache.frontmatter)) return true;
    return Array.isArray(cache.listItems) && cache.listItems.some(item => item.task !== undefined && item.task !== null);
  }
  parseVaultFile(file, raw) {
    const out = [];
    if (isPersonalTaskPath(file.path, this.app)) {
      const parsed = parsePersonalTasks(raw);
      if (parsed) {
        for (const item of parsed.tasks) {
          if (this.dbRecords.has(item.data.id)) continue;
          const values = normalizeValues({ ...item.data, description: item.description });
          out.push(freezeRecord({ id: item.data.id, source: { kind: "personal", path: file.path, line: 0, ref: item.data.id }, heads: [digest(item.text)], values }));
        }
      }
      return out;
    }
    const fm = this.app.metadataCache?.getFileCache?.(file)?.frontmatter || splitFrontmatter(raw)?.frontmatter;
    if (fm?.orbit_kind === "document-task") {
      const id = UUID.test(fm.orbit_id || "") ? fm.orbit_id : digest(`doc:${file.path}`).slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-4$3-8$4-$5");
      const title = file.basename || file.path.split("/").at(-1).replace(/\.md$/i, "");
      const values = normalizeValues({ title, status: STATUSES.includes(fm.orbit_status) ? fm.orbit_status : "todo", priority: PRIORITIES.includes(fm.orbit_priority) ? fm.orbit_priority : "none", due: validDueDate(fm.orbit_due || "") ? (fm.orbit_due || "") : "", note: file.path });
      out.push(freezeRecord({ id, source: { kind: "document-task", path: file.path, line: 0, ref: file.path }, heads: [digest(raw)], values }));
      return out;
    }
    const lines = raw.split(/\r?\n/);
    let inFm = lines[0]?.trim() === "---", fence = "";
    for (let i = inFm ? 1 : 0; i < lines.length; i++) {
      const line = lines[i];
      if (inFm) { if (line.trim() === "---" || line.trim() === "...") inFm = false; continue; }
      const fmFence = /^\s*(`{3,}|~{3,})/.exec(line);
      if (fmFence) { if (!fence) fence = fmFence[1][0]; else if (fmFence[1][0] === fence) fence = ""; continue; }
      if (fence) continue;
      const m = CHECKBOX_LINE.exec(line);
      if (!m) continue;
      const mark = m[2].toLowerCase(), rest = m[4].trim();
      const bid = BLOCK_ID_TAIL.exec(rest), title = rest.replace(BLOCK_ID_TAIL, "").trim();
      if (!title) continue;
      const id = bid ? bid[1] : digest(`cb:${file.path}:${i}:${title}`).slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-4$3-8$4-$5");
      const status = mark === "x" ? "done" : mark === "-" ? "canceled" : "todo";
      const values = normalizeValues({ title, status, note: file.path });
      out.push(freezeRecord({ id, source: { kind: "checkbox", path: file.path, line: i, ref: `${file.path}:${i}` }, heads: [digest(`${file.path}:${i}:${line}`)], values }));
    }
    return out;
  }
  async scanInternal() {
    if (this.disposed) return;
    this.dirty = false;
    this.dirtyPaths.clear();
    this.diagnostics = [];
    this.quarantinedFiles.clear();
    const files = (this.app.vault?.getMarkdownFiles?.() || []).filter(f => this.inScope(f.path));
    const livePaths = new Set(files.map(f => f.path));
    for (const p of [...this.fileCache.keys()]) if (!livePaths.has(p)) this.fileCache.delete(p);
    const known = [], uncached = [];
    for (const f of files) {
      const maybe = this.mayHoldTasks(f);
      if (maybe === false) { this.fileCache.delete(f.path); continue; }
      if (maybe === true) known.push(f);
      else uncached.push(f);
    }
    if (uncached.length > SCOPE_LIMIT) {
      uncached.sort((a, b) => (b.stat?.mtime || 0) - (a.stat?.mtime || 0));
      const trimmed = uncached.slice(0, SCOPE_LIMIT);
      this.plugin.setIssue?.("scope-size", new Error(t("Only the newest {limit} notes were read for tasks.", { limit: SCOPE_LIMIT })));
      uncached.length = 0; uncached.push(...trimmed);
    } else {
      this.plugin.setIssue?.("scope-size", null);
    }
    const candidates = [...known, ...uncached];
    for (let i = 0; i < candidates.length; i += READ_BATCH) {
      await Promise.all(candidates.slice(i, i + READ_BATCH).map(async file => {
        if ((file.stat?.size || 0) > MAX_NOTE_BYTES) { this.quarantinedFiles.set(file.path, { path: file.path, reason: "too-large" }); return; }
        const stamp = `${file.stat?.mtime || 0}:${file.stat?.size || 0}`;
        const prev = this.fileCache.get(file.path);
        if (prev && prev.stamp === stamp) return;
        try {
          const raw = typeof this.app.vault.cachedRead === "function" ? await this.app.vault.cachedRead(file) : await this.app.vault.read(file);
          this.fileCache.set(file.path, { stamp, records: this.parseVaultFile(file, raw) });
        } catch (error) {
          this.quarantinedFiles.set(file.path, { path: file.path, reason: error?.message || "read-error" });
        }
      }));
    }
    const vaultMap = new Map();
    for (const entry of this.fileCache.values()) for (const r of entry.records) vaultMap.set(r.id, r);
    this.vaultRecords = vaultMap;
    this.rebuild();
  }
  rebuild() {
    const merged = new Map(this.vaultRecords);
    for (const [id, rec] of this.dbRecords) merged.set(id, rec);
    const byNote = new Map();
    for (const rec of merged.values()) {
      const notes = new Set([rec.values.note, rec.source.path, ...(rec.values.links || [])].filter(p => typeof p === "string" && p.endsWith(".md")));
      for (const p of notes) { if (!byNote.has(p)) byNote.set(p, []); byNote.get(p).push(rec); }
    }
    this.records = merged;
    this.byNoteIndex = byNote;
    this.listCache = Object.freeze([...merged.values()]);
    this.revision++;
    this.recordsRevision++;
    if (!this.disposed) this.app.workspace?.trigger?.("orbit-workspace:changed", { revision: this.revision, recordsRevision: this.recordsRevision });
  }
  list() { return this.listCache || Object.freeze([]); }
  count() { return this.records.size; }
  hasAny() { return this.records.size > 0; }
  get(id) { return this.records.get(id) || null; }
  byNote(path) { return this.byNoteIndex.get(path) || []; }
  quarantined() { return [...this.quarantinedFiles.values()]; }
  query(args = {}) {
    let items = this.list();
    if (args.status) items = items.filter(r => r.values.status === args.status);
    if (args.priority) items = items.filter(r => r.values.priority === args.priority);
    if (args.archived !== undefined) items = items.filter(r => Boolean(r.values.archived) === Boolean(args.archived));
    if (args.path) items = items.filter(r => r.source.path === args.path || r.values.note === args.path || (r.values.links || []).includes(args.path));
    if (args.text) { const q = String(args.text).toLowerCase(); items = items.filter(r => r.values.title.toLowerCase().includes(q) || (r.values.description || "").toLowerCase().includes(q)); }
    return { items: [...items], total: items.length, revision: this.revision };
  }
  recordHistory(id, event, before, after) {
    if (this.disposed || !this.plugin.deviceId?.()) return;
    const at = new Date().toISOString();
    const b = before ? observedItem(before) : undefined, a = after ? observedItem(after) : undefined;
    const [left, right] = event === "changed" ? changedPair(b, a) : [b, a];
    if (event === "changed" && !Object.keys(left).length && !Object.keys(right).length) return;
    void this.historyStore.append([{ v: 1, at, id, event, ...(left && Object.keys(left).length ? { before: left } : {}), ...(right && Object.keys(right).length ? { after: right } : {}) }]).catch(() => {});
  }
  assertRelations(id, norm, pool) {
    if (norm.parentId) { const why = refusal(pool, "parent", id, norm.parentId); if (why) throw new Error(why); }
    for (const b of norm.blockedBy || []) { const why = refusal(pool, "blockedBy", id, b); if (why) throw new Error(why); }
  }
  createTask(values = {}, forcedId = "") {
    return this.enqueue(async () => {
      const id = forcedId && UUID.test(forcedId) ? forcedId : newId();
      if (this.records.has(id)) throw new Error("Task already exists; nothing was overwritten.");
      const norm = normalizeValues(values);
      this.assertRelations(id, norm, this.list());
      const at = new Date().toISOString();
      const dbPath = await this.appendDbEvent({ schema: 1, op: "create", id, at, rev: 1, values: norm, source: { kind: "db", path: place("tasksDb"), line: -1, ref: id } });
      const rec = freezeRecord({ id, source: { kind: "db", path: dbPath, line: -1, ref: id }, heads: ["1"], values: norm });
      this.dbRecords.set(id, rec);
      this.rebuild();
      this.recordHistory(id, "created", null, rec);
      return rec;
    });
  }
  updateTask(id, patch = {}, { expectedHeads } = {}) {
    return this.enqueue(async () => {
      const current = this.records.get(id);
      if (!current) throw new Error("Personal task no longer exists.");
      if (expectedHeads && !sameHeads(current.heads, expectedHeads)) throw Object.assign(new Error("Task changed. Refresh and try again."), { code: "CONFLICT" });
      if (current.source.kind === "checkbox" && patch.status !== undefined && Object.keys(patch).length === 1) {
        const file = this.app.vault.getAbstractFileByPath(current.source.path);
        if (file instanceof TFile) {
          const mark = patch.status === "done" ? "x" : patch.status === "canceled" ? "-" : " ";
          await this.app.vault.process(file, raw => {
            const lines = raw.split("\n");
            if (lines[current.source.line] && CHECKBOX_LINE.test(lines[current.source.line])) {
              lines[current.source.line] = lines[current.source.line].replace(CHECKBOX_LINE, `$1${mark}$3$4`);
            }
            return lines.join("\n");
          });
          this.fileCache.delete(file.path);
          await this.scanInternal();
          return this.records.get(id) || current;
        }
      }
      const nextValues = normalizeValues({ ...patch, updatedAt: new Date().toISOString() }, current.values);
      this.assertRelations(id, nextValues, this.list().filter(r => r.id !== id));
      const nextRev = (Number(current.heads[0]) || 0) + 1;
      const at = nextValues.updatedAt;
      const dbPath = await this.appendDbEvent({ schema: 1, op: "update", id, at, rev: nextRev, values: nextValues, source: { kind: "db", path: place("tasksDb"), line: -1, ref: id } });
      const rec = freezeRecord({ id, source: { kind: "db", path: dbPath, line: -1, ref: id }, heads: [String(nextRev)], values: nextValues });
      this.dbRecords.set(id, rec);
      this.rebuild();
      this.recordHistory(id, "changed", current, rec);
      return rec;
    });
  }
  toggleTask(id, expectedHeads) {
    const current = this.get(id);
    if (!current) throw new Error("Personal task no longer exists.");
    return this.updateTask(id, { status: current.values.status === "done" ? "todo" : "done" }, expectedHeads ? { expectedHeads } : {});
  }
  removeTask(id) {
    return this.enqueue(async () => {
      const current = this.dbRecords.get(id);
      if (!current) return false;
      const at = new Date().toISOString();
      await this.appendDbEvent({ schema: 1, op: "delete", id, at, rev: (Number(current.heads[0]) || 0) + 1 });
      this.dbRecords.delete(id);
      this.rebuild();
      this.recordHistory(id, "removed", current, null);
      return true;
    });
  }
  linkDocument(taskId, notePath, expectedHeads, link = true) {
    const current = this.get(taskId);
    if (!current) throw new Error("Personal task no longer exists.");
    const links = new Set(current.values.links || []);
    if (link) links.add(notePath); else links.delete(notePath);
    return this.updateTask(taskId, { links: [...links] }, expectedHeads ? { expectedHeads } : {});
  }
  async migrateFromMarkdown(path = place("tasks"), { dryRun = false } = {}) {
    return this.enqueue(async () => {
      const adapter = this.app.vault.adapter;
      if (!await adapter.exists(path)) return { tasks: [], keptText: "", stats: { imported: 0, skipped: 0, preservedBlocks: 0 }, applied: false };
      const raw = await adapter.read(path);
      const { tasks, keptText, stats } = extractLegacyMarkdown(raw);
      let imported = 0, skipped = 0;
      const out = [];
      for (const item of tasks) {
        if (this.dbRecords.has(item.id)) { skipped++; continue; }
        const values = normalizeValues(item);
        const rec = freezeRecord({ id: item.id, source: { kind: "db", path: place("tasksDb"), line: -1, ref: item.id }, heads: ["1"], values });
        out.push(rec);
        imported++;
        if (!dryRun) {
          await this.appendDbEvent({ schema: 1, op: "migrate", id: item.id, at: values.updatedAt, rev: 1, values, source: rec.source });
          this.dbRecords.set(item.id, rec);
        }
      }
      if (!dryRun && imported) {
        if (keptText.trim()) await adapter.write(path, `${keptText}\n`);
        this.fileCache.delete(path);
        this.rebuild();
      }
      return { tasks: out, keptText, stats: { imported, skipped, preservedBlocks: stats.preservedBlocks }, applied: !dryRun && imported > 0 };
    });
  }
  async moveTaskBlocks(fromPath, toPath, ids, period) {
    return this.enqueue(async () => {
      const vault = this.app.vault, fromFile = vault.getAbstractFileByPath(fromPath);
      if (!(fromFile instanceof TFile)) throw new Error("Source task list is missing.");
      const raw = await vault.read(fromFile), { raw: nextFrom, blocks } = removeBlocks(raw, ids);
      const existingTo = vault.getAbstractFileByPath(toPath), created = !(existingTo instanceof TFile);
      let toFile = existingTo;
      if (created) toFile = await vault.create(toPath, insertBlocks(quarterPageText(period), blocks));
      else await vault.process(toFile, dest => insertBlocks(dest, blocks));
      try {
        await vault.process(fromFile, () => nextFrom);
      } catch (error) {
        if (created && toFile) { try { await vault.delete(toFile); } catch {} }
        throw error;
      }
      this.fileCache.delete(fromPath); this.fileCache.delete(toPath);
      await this.scanInternal();
      return { moved: ids.length, toPath };
    });
  }
  history(id, limit = 50) { return this.historyStore.query(id, limit); }
  async boardLayout() {
    const adapter = this.app.vault.adapter, root = place("state"), lists = [];
    if (await adapter.exists(root)) {
      for (const f of (await adapter.list(root)).files || []) {
        const parsed = stateFileOf(f);
        if (parsed?.name === boardLayout.STATE_NAME && parsed?.extension === boardLayout.STATE_EXTENSION) {
          try { lists.push(boardLayout.parse(await adapter.read(f))); } catch {}
        }
      }
    }
    return { nodes: boardLayout.fold(lists) };
  }
  async setBoardLayout({ nodes = [] } = {}) {
    return this.enqueue(async () => {
      const device = this.plugin.deviceId?.();
      if (!device) return { nodes: [] };
      const p = stateFile(boardLayout.STATE_NAME, device, boardLayout.STATE_EXTENSION), adapter = this.app.vault.adapter;
      const own = await adapter.exists(p) ? boardLayout.parse(await adapter.read(p)) : [];
      const merged = boardLayout.merge(own, nodes, id => this.records.has(id));
      await ensureFolder(this.app.vault, place("state"));
      await adapter.write(p, boardLayout.serialize(merged));
      return { nodes: merged };
    });
  }
  async exportCanvas(ids, opts = {}) {
    const wanted = new Set(Array.isArray(ids) && ids.length ? ids : this.list().map(r => r.id));
    const records = this.list().filter(r => wanted.has(r.id));
    const data = canvasData(records, opts);
    const title = String(opts.title || "Orbit tasks").replace(/[\\/:*?"<>|]+/g, "-").trim() || "Orbit tasks";
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const outPath = `${place("canvases")}/${title} ${stamp}.canvas`;
    await ensureFolder(this.app.vault, place("canvases"));
    await this.app.vault.adapter.write(outPath, `${JSON.stringify(data, null, 2)}\n`);
    return { path: outPath, count: records.length };
  }
  dispose() {
    this.disposed = true;
    clearTimeout(this.timer); this.timer = null;
    void this.historyStore?.dispose?.();
    this.fileCache.clear();
  }
}
module.exports = { WorkspaceService, DEFAULT_SCOPE, normalizeValues };
