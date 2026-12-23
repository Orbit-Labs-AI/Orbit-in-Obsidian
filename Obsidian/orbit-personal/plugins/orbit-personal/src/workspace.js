"use strict";
const { TFile } = require("obsidian");
const { digest } = require("../../../../orbit-core/markdown/markdown");
const { splitFrontmatter } = require("../../../../orbit-core/markdown/frontmatter");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { place, inStore, within, monthOf, monthFolder, stateFile, stateFileOf, ensureFolder } = require("../../../core/store-layout");
const { revealInNote } = require("../../../core/reveal");
const { newId } = require("../../../core/constants");
const { STATUSES, PRIORITIES, storedDueDate, validDueDate, taskDocumentKind, isPersonalTaskPath, parsePersonalTasks, writtenValues, extractLegacyMarkdown
} = require("../../../core/personal-tasks");
const { refusal } = require("../../../core/task-graph");
const { fileText, isAbsent } = require("../../../../orbit-core/storage/absent");
const { storeRetry } = require("../../../../orbit-core/storage/store-retry");
const { archivedPath, atomicWriteFile, renamedPath } = require("../../../../orbit-core/storage/vault-paths");
const { readRecord } = require("../../../../orbit-core/runtime/record-file");
const { onQuit } = require("../../../../orbit-core/runtime/quit");
const { rewriteNote, rewriteProperties } = require("../../../../orbit-core/storage/open-editor");
const { withoutMark } = require("../../../../orbit-core/storage/note-text");
const { appendLines, parseLines } = require("./device-lines");
const { TITLE_LIMIT, oneLine, shownTitle, checkboxesIn, findCheckbox, editCheckbox } = require("./checkbox-lines");
const { HistoryStore, observedItem, changedPair, stable } = require("./history-store");
const boardLayout = require("./board-layout");
const { canvasData } = require("./canvas");

const SCOPE_LIMIT = 5000, MAX_NOTE_BYTES = 2 * 1048576, READ_BATCH = 32;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DEFAULT_SCOPE = Object.freeze({ schema: 1, watchedFolders: Object.freeze([]), excludedFolders: Object.freeze([]) });
const BOX_MARKS = Object.freeze({ todo: " ", done: "x", canceled: "-" });
const deterministicUuid = seed => digest(seed).slice(0, 30).replace(/^(.{8})(.{4})(.{3})(.{3})(.{12})$/, "$1-$2-4$3-8$4-$5");
const hiddenSegment = p => String(p || "").split("/").some(s => s.startsWith("."));
const normFolder = f => String(f || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
const TASK_FIELDS = Object.freeze(["title", "description", "status", "priority", "due", "labels", "project", "cycle", "parentId", "related", "blockedBy",
  "links", "note", "rank", "archived", "createdAt", "updatedAt"]);
const STOPPED = "Orbit in Obsidian Personal is not running. Enable it and try again.";
const CHANGED_ELSEWHERE = "Task changed after display; review before saving.";
const conflict = () => Object.assign(new Error(t(CHANGED_ELSEWHERE)), { code: "CONFLICT" });
const isTaskEvent = value => value?.schema === 1 && UUID.test(value.id || "");
const sameHeads = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && [...a].sort().join("\0") === [...b].sort().join("\0");
const plainObject = value => (value && typeof value === "object" && !Array.isArray(value) ? value : null);
function scopeOf(value) {
  const folders = key => Object.freeze((Array.isArray(value[key]) ? value[key] : []).map(normFolder).filter(Boolean));
  return Object.freeze({ schema: 1, watchedFolders: folders("watchedFolders"), excludedFolders: folders("excludedFolders") });
}
const compareIso = (a, b) => (Date.parse(a || "") || 0) - (Date.parse(b || "") || 0);

function normalizeValues(raw = {}, prev = null) {
  const base = prev || {};
  const title = shownTitle(raw.title ?? base.title);
  if (!title) throw new Error(t("Task title is required."));
  const status = raw.status !== undefined ? raw.status : (base.status || "todo");
  if (!STATUSES.includes(status)) throw new Error(t("Personal task has an unsupported orbit_status."));
  const priority = raw.priority !== undefined ? raw.priority : (base.priority || "none");
  if (!PRIORITIES.includes(priority)) throw new Error(t("Invalid personal task priority."));
  const due = raw.due !== undefined ? String(raw.due || "").trim() : (base.due || "");
  if (!storedDueDate(due)) throw new Error(t("Use a valid YYYY-MM-DD due date."));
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

function checkInput(values, former = {}) {
  if (oneLine(values.title).length > TITLE_LIMIT) throw new Error(t("Enter a title of 1–300 characters on one line."));
  if (values.due && values.due !== former.due && !validDueDate(String(values.due).trim())) throw new Error(t("Use a valid YYYY-MM-DD due date."));
  if (values.rank !== undefined && !Number.isFinite(values.rank)) throw new Error(t("Invalid rank."));
}
const changedFields = (before, after) => Object.keys(after).filter(key => !["createdAt", "updatedAt"].includes(key) && stable(before[key]) !== stable(after[key]));
const only = (values, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(values, key)).map(key => [key, values[key]]));
function foldTaskEvents(events) {
  const records = new Map(), last = new Map(), deleted = new Map();
  const isNoEdit = event => event.op === "update" && !(Date.parse(event.values?.updatedAt) > deleted.get(event.id));
  events.sort((a, b) => compareIso(a.at, b.at) || (a.rev || 0) - (b.rev || 0));
  for (const event of events) {
    const { id } = event, previous = records.get(id);
    last.set(id, Math.max(last.get(id) || 0, Date.parse(event.at) || 0));
    if (event.op === "delete") { records.delete(id); deleted.set(id, Date.parse(event.at) || 0); continue; }
    if (!previous && deleted.has(id) && isNoEdit(event)) continue;
    try {
      const given = event.values || {}, isPart = previous && Array.isArray(event.changed);
      const values = normalizeValues(isPart ? only(given, [...event.changed, "updatedAt"]) : given, previous?.values || null);
      const rev = Math.max(event.rev || 1, previous ? Number(previous.heads[0]) + 1 : 1);
      records.set(id, freezeRecord({ id, source: event.source || { kind: "db", path: place("tasksDb"), line: -1, ref: id }, heads: [String(rev)], values }));
    } catch {}
  }
  return { records, last };
}

function freezeRecord({ id, source, heads, values }) {
  const isCheckbox = source?.kind === "checkbox";
  const isPersonal = source?.kind === "db" || source?.kind === "personal" || Boolean(source?.personal);
  const frozenSource = Object.freeze({ ...source, ...(isPersonal ? { personal: true } : {}) });
  return Object.freeze({
    id,
    nativeKind: isCheckbox ? "todo" : "task",
    source: frozenSource,
    heads: Object.freeze([...heads]),
    values: Object.isFrozen(values) ? values : Object.freeze({ ...values }),
  });
}

class WorkspaceService {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, version: 1, scope: DEFAULT_SCOPE, scopeError: "", diagnostics: [],
      dbRecords: new Map(), vaultRecords: new Map(), records: new Map(), byNoteIndex: new Map(),
      fileCache: new Map(), quarantinedFiles: new Map(), baseline: new Map(),
      revision: 0, recordsRevision: 0, started: false, disposed: false, scanning: null,
      dirty: false, isStale: true, timer: null, dbTimer: null, queue: Promise.resolve(), saving: Promise.resolve(), listCache: null, watching: false, offQuit: null,
      noteRetry: storeRetry(() => this.scan().catch(() => {})),
      taskFiles: new Map(), damagedLines: new Map(), lastChange: new Map(), taskFilesUnread: false,
      taskRetry: storeRetry(() => this.reloadDb().catch(() => {})),
      historyStore: new HistoryStore(plugin.app.vault.adapter, { device: () => plugin.deviceId?.(), logger: plugin.logger }),
    });
  }
  enqueue(op) {
    const run = this.queue.then(() => { if (this.disposed) throw new Error(t(STOPPED)); return op(); });
    this.queue = run.catch(() => {});
    return run;
  }
  save(op) {
    if (this.disposed) return Promise.reject(new Error(t(STOPPED)));
    const run = this.queue.then(op);
    this.queue = this.saving = run.catch(() => {});
    return run;
  }
  async start() {
    if (this.started || this.disposed) return;
    this.watch();
    await this.enqueue(async () => {
      await this.loadScope();
      await this.loadDb();
      await this.scanInternal();
    });
    if (this.disposed) return;
    this.started = true;
    void this.historyStore.prune().catch(error => this.plugin.logger?.warn?.("history.prune-failed", { error: error?.code || error?.name }));
  }
  watch() {
    const { vault, metadataCache } = this.app;
    if (this.watching || typeof vault?.on !== "function") return;
    this.watching = true;
    this.offQuit = onQuit(this.app, () => this.saving.then(() => this.historyStore.lock));
    const on = (source, name, react) => { this.plugin.registerEvent?.(source.on(name, (...given) => { if (!this.disposed) react(...given); })); };
    for (const name of ["create", "modify", "delete"]) on(vault, name, file => this.fileChanged([file?.path]));
    on(vault, "rename", (file, old) => {
      this.fileChanged([file?.path, old]);
      void this.followRename(file?.path, old).catch(error => this.plugin.logger?.warn?.("tasks.links-not-moved", { error: error?.code || error?.name }));
    });
    if (typeof metadataCache?.on === "function") on(metadataCache, "changed", file => {
      if (!this.fileCache.has(file?.path) && this.inScope(file?.path) && this.mayHoldTasks(file)) this.schedule();
    });
  }
  fileChanged(paths) {
    const isAny = test => paths.some(path => typeof path === "string" && test(path));
    const isOtherBoard = path => { const state = stateFileOf(path); return state?.name === boardLayout.STATE_NAME && state.device !== this.plugin.deviceId?.(); };
    if (isAny(path => path === place("scope"))) void this.reloadScope();
    else if (isAny(path => within(path, place("tasksDb")))) this.scheduleDbReload();
    else if (isAny(isOtherBoard)) this.app.workspace?.trigger?.("orbit-board-layout:changed");
    else if (isAny(path => path.endsWith(".md") && !hiddenSegment(path))) this.schedule();
  }
  async followRename(to, from) {
    if (typeof to !== "string" || typeof from !== "string" || !from || to === from) return;
    const moved = path => renamedPath(path, to, from) || path, id = deterministicUuid(`doc:${from}`), file = this.app.vault.getAbstractFileByPath(to);
    await this.save(async () => {
      if (this.dbRecords.has(id) && file instanceof TFile) await rewriteProperties(this.app, file, properties => {
        if (properties.orbit_kind === "document-task" && !UUID.test(properties.orbit_id || "")) properties.orbit_id = id;
      });
      for (const record of [...this.dbRecords.values()]) {
        const { note, links, updatedAt } = record.values;
        if (moved(note) !== note || links.some(path => moved(path) !== path)) await this.writeTask(record, { note: moved(note), links: links.map(moved) }, updatedAt);
      }
    });
  }
  async loadScope() {
    const path = place("scope"), { adapter } = this.app.vault;
    const found = await readRecord({ read: file => fileText(adapter, file) }, path, plainObject);
    if (found.unreadable) {
      this.scopeError = t("The scan scope in {path} cannot be used: {error}", { path, error: t("the file cannot be read") });
      throw new Error(this.scopeError);
    }
    this.scope = scopeOf(found.value || {});
    this.scopeError = "";
  }
  async reloadScope() {
    try { await this.enqueue(() => this.loadScope()); }
    catch (error) { this.plugin.setIssue?.("scope", error); return; }
    this.plugin.setIssue?.("scope", null);
    this.schedule();
    if (!this.started) void this.plugin.start?.();
  }
  async configure(patch) {
    return this.save(async () => {
      const next = scopeOf({ ...this.scope, ...patch });
      await ensureFolder(this.app.vault, place("data"));
      await this.app.vault.adapter.write(place("scope"), `${JSON.stringify(next, null, 2)}\n`);
      this.scope = next;
      this.scopeError = "";
      this.plugin.setIssue?.("scope", null);
      this.fileCache.clear();
      this.isStale = true;
      await this.scanInternal();
      return { watchedFolders: [...next.watchedFolders], excludedFolders: [...next.excludedFolders] };
    });
  }
  inScope(path) {
    if (typeof path !== "string" || !path.endsWith(".md") || hiddenSegment(path)) return false;
    if (inStore(path)) return path === place("tasks") || isPersonalTaskPath(path, this.app);
    if (this.scope.excludedFolders.some(f => within(path, f))) return false;
    const { watchedFolders } = this.scope;
    if (watchedFolders.some(folder => within(path, folder) && archivedPath(folder, this.app))) return true;
    return (!watchedFolders.length || watchedFolders.some(folder => within(path, folder))) && !archivedPath(path, this.app);
  }
  dbFile() {
    return `${place("tasksDb")}/${monthOf(new Date().toISOString())}/local--${this.plugin.deviceId?.() || "local"}.jsonl`;
  }
  async listTaskFiles() {
    const adapter = this.app.vault.adapter, root = place("tasksDb"), files = [], unread = [];
    const known = folder => [...this.taskFiles.keys()].filter(path => within(path, folder));
    const listed = async (folder, take) => {
      try { if (!await isAbsent(adapter, folder)) await take(await adapter.list(folder)); }
      catch { unread.push(folder); files.push(...known(folder).filter(path => !files.includes(path))); }
    };
    await listed(root, async ({ folders = [] }) => {
      for (const folder of folders) {
        if (monthFolder(folder.slice(folder.lastIndexOf("/") + 1))) await listed(folder, month => { files.push(...(month.files || []).filter(path => path.endsWith(".jsonl"))); });
      }
    });
    return { files: files.sort(), unread };
  }
  async loadDb() {
    const adapter = this.app.vault.adapter, { files, unread } = await this.listTaskFiles(), read = new Map();
    for (let i = 0; i < files.length; i += READ_BATCH) {
      await Promise.all(files.slice(i, i + READ_BATCH).map(async path => {
        try {
          const text = await fileText(adapter, path);
          if (text !== null) read.set(path, this.taskEventsIn(path, text));
        } catch {
          unread.push(path);
          if (this.taskFiles.has(path)) read.set(path, this.taskFiles.get(path));
        }
      }));
    }
    const { records, last } = foldTaskEvents(files.flatMap(path => read.get(path) || []));
    this.taskFiles = read;
    this.dbRecords = records;
    this.isStale = true;
    this.lastChange = last;
    this.taskFilesUnread = unread.length > 0;
    if (this.taskFilesUnread) this.taskRetry.schedule(); else this.taskRetry.reset();
    this.plugin.setIssue?.("tasks-db", this.taskFilesUnread ? new Error(t("Some task files cannot be read right now, so tasks may be missing or out of date. Orbit tries again by itself.")) : null);
  }
  taskEventsIn(path, text) {
    const { lines, damaged } = parseLines(text, isTaskEvent);
    if (damaged && this.damagedLines.get(path) !== damaged) this.plugin.logger?.warn?.("tasks.unreadable-lines", { path, lines: damaged });
    this.damagedLines.set(path, damaged);
    return lines;
  }
  stampFor(id) { return new Date(Math.max(Date.now(), (this.lastChange.get(id) || 0) + 1)).toISOString(); }
  async appendDbEvent(event) {
    const path = this.dbFile();
    try { await appendLines(this.app.vault, path, `${JSON.stringify(event)}\n`); }
    catch (cause) {
      this.plugin.logger?.warn?.("tasks.write-failed", { error: cause?.code || cause?.name });
      throw Object.assign(new Error(t("The task was not saved, because its file could not be written. Try again.")), { cause });
    }
    this.taskFiles.set(path, [...(this.taskFiles.get(path) || []), event]);
    this.lastChange.set(event.id, Date.parse(event.at) || 0);
    return path;
  }
  async writeTask(current, values, patchedAt) {
    const { id } = current, next = normalizeValues({ ...values, updatedAt: patchedAt }, current.values);
    const isStored = this.dbRecords.has(id), changed = changedFields(current.values, next);
    if (isStored && !changed.length) return current;
    const rev = (Number(current.heads[0]) || 0) + 1, source = { kind: "db", path: place("tasksDb"), line: -1, ref: id };
    const path = await this.appendDbEvent({ schema: 1, op: "update", id, at: this.stampFor(id), rev, values: next, ...(isStored ? { changed } : {}), source });
    const record = freezeRecord({ id, source: { ...source, path }, heads: [String(rev)], values: next });
    this.dbRecords.set(id, record);
    this.rebuild();
    this.recordHistory(id, "changed", current, record);
    return record;
  }
  reloadDb() {
    return this.enqueue(async () => {
      await this.loadDb();
      this.rebuild();
    });
  }
  refresh() {
    return this.enqueue(async () => {
      await this.loadDb();
      await this.scanInternal();
    });
  }
  forget() {
    this.fileCache.clear();
    this.historyStore.reset();
  }
  scheduleDbReload(delay = 80) {
    if (this.disposed) return;
    clearTimeout(this.dbTimer);
    this.dbTimer = setTimeout(() => {
      this.dbTimer = null;
      void this.reloadDb().catch(() => {});
    }, delay);
  }
  schedule(delay = 250) {
    if (this.disposed || (!this.started && this.scopeError)) return;
    this.dirty = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.scan().catch(() => {}); }, delay);
  }
  async settle() {
    if (this.dbTimer) {
      clearTimeout(this.dbTimer);
      this.dbTimer = null;
      await this.reloadDb();
    }
    if (!this.dirty && !this.timer && !this.scanning) return;
    clearTimeout(this.timer); this.timer = null;
    if (this.scanning) { await this.scanning; if (!this.dirty) return; }
    if (this.dirty) await this.scan();
  }
  scan() {
    if (this.disposed) return Promise.resolve();
    if (!this.scanning) this.scanning = this.enqueue(() => this.scanInternal()).finally(() => {
      this.scanning = null;
      if (this.dirty && !this.timer) this.schedule();
    });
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
          const values = normalizeValues(writtenValues(item));
          out.push(freezeRecord({ id: item.data.id, source: { kind: "personal", path: file.path, line: 0, ref: item.data.id }, heads: [digest(item.text)], values }));
        }
      }
      return out;
    }
    const fm = raw.includes("orbit_kind") ? splitFrontmatter(raw).properties : null;
    if (fm?.orbit_kind === "document-task") {
      const id = UUID.test(fm.orbit_id || "") ? fm.orbit_id : deterministicUuid(`doc:${file.path}`);
      const title = file.basename || file.path.split("/").at(-1).replace(/\.md$/i, "");
      const values = normalizeValues({ title, status: STATUSES.includes(fm.orbit_status) ? fm.orbit_status : "todo",
        priority: PRIORITIES.includes(fm.orbit_priority) ? fm.orbit_priority : "none", due: validDueDate(fm.orbit_due || "") ? (fm.orbit_due || "") : "",
        note: file.path });
      out.push(freezeRecord({ id, source: { kind: "document-task", path: file.path, line: 0, ref: file.path }, heads: [digest(raw)], values }));
      return out;
    }
    for (const box of checkboxesIn(raw)) {
      const { line, mark } = box, ref = `${file.path}:${line}`, status = mark.toLowerCase() === "x" ? "done" : mark === "-" ? "canceled" : "todo";
      out.push(freezeRecord({ id: box.id || deterministicUuid(`cb:${ref}:${box.seed}`), source: { kind: "checkbox", path: file.path, line, ref, ...(box.id ? { named: true } : {}), ...(box.anchor ? { blockId: box.anchor } : {}) },
        heads: [digest(`${ref}:${box.text.replace(/\r$/, "")}`)], values: normalizeValues({ title: box.title, status, note: file.path }) }));
    }
    return out;
  }
  async scanInternal() {
    if (this.disposed) return;
    this.dirty = false;
    this.diagnostics = [];
    const asideOf = () => JSON.stringify([...this.quarantinedFiles.values()]), formerAside = asideOf(), forget = path => { if (this.fileCache.delete(path)) this.isStale = true; };
    this.quarantinedFiles.clear();
    const files = (this.app.vault?.getMarkdownFiles?.() || []).filter(f => this.inScope(f.path));
    const livePaths = new Set(files.map(f => f.path));
    for (const p of [...this.fileCache.keys()]) if (!livePaths.has(p)) forget(p);
    const known = [], uncached = [];
    for (const f of files) {
      const maybe = this.mayHoldTasks(f);
      if (maybe === false) { forget(f.path); continue; }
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
    let isUnread = false;
    for (let i = 0; i < candidates.length; i += READ_BATCH) {
      await Promise.all(candidates.slice(i, i + READ_BATCH).map(async file => {
        if ((file.stat?.size || 0) > MAX_NOTE_BYTES) {
          this.quarantinedFiles.set(file.path, { path: file.path, reason: "too-large" });
          return;
          }
        const stamp = `${file.stat?.mtime || 0}:${file.stat?.size || 0}:${file.stat?.ctime || 0}`;
        const prev = this.fileCache.get(file.path);
        if (prev && prev.stamp === stamp) return;
        const setAside = error => { this.quarantinedFiles.set(file.path, { path: file.path, reason: error?.message || "read-error" }); };
        let raw;
        try { raw = typeof this.app.vault.cachedRead === "function" ? await this.app.vault.cachedRead(file) : await this.app.vault.read(file); }
        catch (error) { isUnread = true; setAside(error); return; }
        try {
          this.fileCache.set(file.path, { stamp, records: this.parseVaultFile(file, raw) });
          this.isStale = true;
        } catch (error) { setAside(error); }
      }));
    }
    if (isUnread) this.noteRetry.schedule(); else this.noteRetry.reset();
    if (!this.isStale && asideOf() === formerAside) return;
    const vaultMap = new Map();
    for (const entry of this.fileCache.values()) for (const r of entry.records) vaultMap.set(r.id, r);
    this.vaultRecords = vaultMap;
    this.rebuild();
  }
  rebuild() {
    this.isStale = false;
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
  hasAny() { return this.list().some(record => record.nativeKind === "task"); }
  get(id) { return this.records.get(id) || null; }
  byNote(path) { return this.byNoteIndex.get(path) || []; }
  quarantined() { return [...this.quarantinedFiles.values()]; }
  query(args = {}) {
    let items = this.list();
    if (args.status) items = items.filter(r => r.values.status === args.status);
    if (args.priority) items = items.filter(r => r.values.priority === args.priority);
    if (args.archived !== undefined) items = items.filter(r => Boolean(r.values.archived) === Boolean(args.archived));
    if (args.path) items = items.filter(r => r.source.path === args.path || r.values.note === args.path || (r.values.links || []).includes(args.path));
    if (args.text) {
      const q = String(args.text).toLowerCase();
      items = items.filter(r => r.values.title.toLowerCase().includes(q) || (r.values.description || "").toLowerCase().includes(q));
      }
    return { items: [...items], total: items.length, revision: this.revision };
  }
  recordHistory(id, event, before, after) {
    if (this.disposed || !this.plugin.deviceId?.()) return;
    const at = new Date().toISOString();
    const b = before ? observedItem(before) : undefined, a = after ? observedItem(after) : undefined;
    const [left, right] = event === "changed" ? changedPair(b, a) : [b, a];
    if (event === "changed" && !Object.keys(left).length && !Object.keys(right).length) return;
    void this.historyStore.append([{ v: 1, at, id, event, ...(left && Object.keys(left).length ? { before: left } : {}),
      ...(right && Object.keys(right).length ? { after: right } : {}) }])
      .catch(error => this.plugin.logger?.warn?.("history.write-failed", { error: error?.code || error?.name }));
  }
  assertRelations(id, next, before = null) {
    const added = key => next[key].filter(other => !before?.[key].includes(other)), kept = (key, fresh) => next[key].filter(other => !fresh.includes(other));
    const parentId = next.parentId === before?.parentId ? "" : next.parentId, blockedBy = added("blockedBy"), related = added("related");
    if (!parentId && !blockedBy.length && !related.length) return;
    const values = { ...next, parentId: parentId ? "" : next.parentId, blockedBy: kept("blockedBy", blockedBy), related: kept("related", related) };
    const pool = [...this.list().filter(record => record.id !== id), { id, nativeKind: "task", source: { personal: true }, values }];
    const allow = (kind, from, to) => { const reason = refusal(pool, kind, from, to); if (reason) throw new Error(t(reason)); };
    if (parentId) { allow("parent", parentId, id); values.parentId = parentId; }
    for (const other of blockedBy) { allow("blocks", other, id); values.blockedBy.push(other); }
    for (const other of related) allow("related", id, other);
  }
  createTask(values = {}, forcedId = "") {
    return this.save(async () => {
      const id = forcedId && UUID.test(forcedId) ? forcedId : newId();
      if (this.records.has(id)) throw new Error(t("Task already exists; nothing was overwritten."));
      checkInput(values);
      const norm = normalizeValues(values);
      this.assertRelations(id, norm);
      const at = this.stampFor(id);
      const dbPath = await this.appendDbEvent({ schema: 1, op: "create", id, at, rev: 1, values: norm, source: { kind: "db", path: place("tasksDb"), line: -1, ref: id } });
      const rec = freezeRecord({ id, source: { kind: "db", path: dbPath, line: -1, ref: id }, heads: ["1"], values: norm });
      this.dbRecords.set(id, rec);
      this.rebuild();
      this.recordHistory(id, "created", null, rec);
      return rec;
    });
  }
  updateTask(id, change = {}, { expectedHeads } = {}) {
    return this.save(async () => {
      const current = this.records.get(id);
      if (!current) throw new Error(t("Personal task no longer exists."));
      if (expectedHeads && !sameHeads(current.heads, expectedHeads)) throw conflict();
      const patch = typeof change === "function" ? change(current.values) : change || {};
      checkInput(patch, current.values);
      if (current.source.kind === "checkbox") return this.writeCheckbox(current, patch);
      this.assertRelations(id, normalizeValues(patch, current.values), current.values);
      return this.writeTask(current, patch, this.stampFor(id));
    });
  }
  async writeCheckbox(current, patch) {
    if (Object.keys(patch).some(key => !["status", "title", "updatedAt"].includes(key))) throw new Error(t("Checkboxes in notes only support changing title or status."));
    const { path } = current.source, file = this.app.vault.getAbstractFileByPath(path), entry = this.fileCache.get(path);
    if (!(file instanceof TFile)) throw new Error(t("Source is unavailable."));
    const title = patch.title === undefined || oneLine(patch.title) === current.values.title ? null : oneLine(patch.title);
    if (title === "") throw new Error(t("Task title is required."));
    const mark = patch.status === undefined ? null : BOX_MARKS[patch.status];
    if (mark === undefined) throw new Error(t("A checkbox in a note is open, done or canceled. Use a task for any other status."));
    const alike = (entry?.records || []).filter(record => record.values.title === current.values.title && !record.source.named);
    const place = Math.max(0, alike.findIndex(record => record.id === current.id)), tasks = this.app.plugins?.plugins?.["obsidian-tasks-plugin"]?.apiV1;
    let line = -1;
    await rewriteNote(this.app, file, withoutMark(raw => {
      const box = findCheckbox(raw, { id: current.id, title: current.values.title }, place, Math.max(1, alike.length));
      if (!box) throw conflict();
      const edited = editCheckbox(raw, box, { mark, title }, { tasks, path });
      line = edited.line;
      return edited.raw;
    }));
    if (entry) entry.stamp = "";
    await this.scanInternal();
    return this.records.get(current.id) || this.fileCache.get(path)?.records.find(record => record.source.line === line) || current;
  }
  toggleTask(id, expectedHeads) {
    return this.updateTask(id, ({ status }) => ({ status: status === "done" ? "todo" : "done" }), expectedHeads ? { expectedHeads } : {});
  }
  removeTask(id) {
    return this.save(async () => {
      if (this.vaultRecords.get(id)?.source.kind === "document-task") throw new Error(t("This task is a note. Delete the note to remove the task."));
      const current = this.dbRecords.get(id);
      if (!current) return false;
      await this.appendDbEvent({ schema: 1, op: "delete", id, at: this.stampFor(id), rev: (Number(current.heads[0]) || 0) + 1 });
      this.dbRecords.delete(id);
      this.rebuild();
      this.recordHistory(id, "removed", current, null);
      return true;
    });
  }
  linkDocument(taskId, notePath, expectedHeads, link = true) {
    if (link && !/\.md$/i.test(notePath || "")) return Promise.reject(new Error(t("Provide the task id and the path of a Markdown note.")));
    const change = ({ links }) => ({ links: link ? [...new Set([...links, notePath])] : links.filter(path => path !== notePath) });
    return this.updateTask(taskId, change, expectedHeads ? { expectedHeads } : {});
  }
  async openSource(id, opts = {}) {
    const rec = this.get(id);
    if (!rec) throw new Error(t("Personal task no longer exists."));
    const path = rec.source?.path?.endsWith(".md") ? rec.source.path : (rec.values?.note?.endsWith(".md") ? rec.values.note : "");
    if (!path) throw new Error(t("This task has no source note."));
    const line = rec.source?.path === path && Number.isInteger(rec.source?.line) && rec.source.line >= 0 ? rec.source.line : 0;
    return revealInNote(this.app, { path, line }, opts);
  }
  async migrateAllLegacy({ dryRun = false } = {}) {
    const targets = new Set([place("tasks")]);
    for (const f of this.app.vault?.getMarkdownFiles?.() || []) {
      if (isPersonalTaskPath(f.path, this.app)) targets.add(f.path);
    }
    let imported = 0, skipped = 0, preservedBlocks = 0, applied = false;
    const tasks = [];
    for (const p of [...targets].sort()) {
      const res = await this.migrateFromMarkdown(p, { dryRun });
      tasks.push(...res.tasks);
      imported += res.stats.imported;
      skipped += res.stats.skipped;
      preservedBlocks += res.stats.preservedBlocks;
      if (res.applied) applied = true;
    }
    return { tasks, stats: { imported, skipped, preservedBlocks }, applied };
  }
  async migrateFromMarkdown(path = place("tasks"), { dryRun = false } = {}) {
    return this.save(async () => {
      const { adapter } = this.app.vault, raw = await fileText(adapter, path);
      if (raw === null) return { tasks: [], keptText: "", stats: { imported: 0, skipped: 0, preservedBlocks: 0 }, applied: false };
      const { tasks, keptText, stats } = extractLegacyMarkdown(raw), out = [];
      const isStored = item => this.lastChange.has(item.id) && !(Date.parse(item.updatedAt) > this.lastChange.get(item.id));
      for (const item of tasks) {
        if (isStored(item)) continue;
        const values = normalizeValues(item), source = { kind: "db", path: place("tasksDb"), line: -1, ref: item.id };
        const record = freezeRecord({ id: item.id, source, heads: ["1"], values });
        out.push(record);
        if (dryRun) continue;
        await this.appendDbEvent({ schema: 1, op: "migrate", id: item.id, at: values.updatedAt, rev: 1, values, source });
        this.dbRecords.set(item.id, record);
      }
      const applied = !dryRun && tasks.length > 0;
      if (applied) {
        const without = text => {
          const left = extractLegacyMarkdown(text);
          if (!left.tasks.every(isStored)) throw new Error(t("{path} changed while Orbit carried the tasks over; run it again.", { path }));
          return left.keptText.trim() ? `${left.keptText}\n` : "";
        };
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) await rewriteNote(this.app, file, withoutMark(without)); else await adapter.write(path, without(raw));
        this.fileCache.delete(path);
        this.vaultRecords = new Map([...this.vaultRecords].filter(([, record]) => record.source.path !== path));
        this.rebuild();
      }
      return { tasks: out, keptText, stats: { imported: out.length, skipped: tasks.length - out.length, preservedBlocks: stats.preservedBlocks }, applied };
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
    return this.save(async () => {
      const device = this.plugin.deviceId?.();
      if (!device) return { nodes: [] };
      const p = stateFile(boardLayout.STATE_NAME, device, boardLayout.STATE_EXTENSION), adapter = this.app.vault.adapter;
      const own = boardLayout.parse(await fileText(adapter, p));
      const isComplete = !this.taskFilesUnread && !this.quarantinedFiles.size;
      const merged = boardLayout.merge(own, nodes, id => !isComplete || this.records.has(id));
      await atomicWriteFile(adapter, p, boardLayout.serialize(merged));
      return { nodes: merged };
    });
  }
  async exportCanvas(ids, opts = {}) {
    const wanted = new Set(Array.isArray(ids) ? ids : this.list().map(r => r.id));
    const records = this.list().filter(r => wanted.has(r.id));
    const data = canvasData(records, opts);
    const title = String(opts.title || "Orbit tasks").replace(/[\\/:*?"<>|]+/g, "-").trim() || "Orbit tasks";
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const { adapter } = this.app.vault, base = `${place("canvases")}/${title} ${stamp}`;
    let outPath = `${base}.canvas`;
    for (let i = 2; await adapter.exists(outPath); i++) outPath = `${base} ${i}.canvas`;
    await ensureFolder(this.app.vault, place("canvases"));
    await adapter.write(outPath, `${JSON.stringify(data, null, 2)}\n`);
    return { path: outPath, count: records.length };
  }
  dispose() {
    this.disposed = true;
    clearTimeout(this.timer); this.timer = null;
    clearTimeout(this.dbTimer); this.dbTimer = null;
    this.taskRetry.reset();
    this.noteRetry.reset();
    this.offQuit?.();
    void this.historyStore?.dispose?.();
    this.fileCache.clear();
  }
}
module.exports = { WorkspaceService, DEFAULT_SCOPE, TASK_FIELDS, normalizeValues };
