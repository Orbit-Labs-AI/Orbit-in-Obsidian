"use strict";
// The vault scan and the task model of the record service. The index holds every task of the task list and its quarter
// pages and every checkbox of the notes in the scan scope, as records:
//
//   { id, kind: "task", nativeKind: "task" | "todo", parentId, depth, childIds, progress, relatedIds, heads: [hash],
//     values: { title, description, status, priority, due, labels, project, cycle, parentId, related, blockedBy, links,
//               note, rank, archived, createdAt?, updatedAt? },
//     source: { path, documentHash, editorHash, line, endLine, blockId, text, checkbox, managed, personal?, stable, … } }
//
// The task list is the note with the property `orbit_kind: tasks` and no `orbit_period`, wherever it is; a quarter page
// (`orbit_period: <YYYY>-Q<n>`) holds the closed tasks rolled out of it (personal-tasks.js). The first task creates the
// task list at place("tasks"). Board and agents write through this service; it keeps the task history
// (history-store.js) and the whiteboard layout (board-layout.js). Store paths come from store-layout.js.
const { parseYaml, TFile } = require("obsidian");
const { randomUUID } = require("node:crypto");
const { place, stateFile, stateFileOf } = require("../../../core/store-layout");
const { DEFAULT_SCOPE, digest, safePath, archivedPath, hiddenPath, assertPhysicalPath, forgetPhysicalPaths, within, inScope, validateScope, splitFrontmatter, scanMarkdown, patchBlock, linkChildren, checkState } = require("../../../../orbit-core/markdown/markdown");
const { canvasData, MAX_CANVAS_ITEMS } = require("./canvas");
const { STATUSES, PRIORITIES, taskDocumentKind, taskData, parsePersonalTasks, appendTask, updatePersonalTask, staleParentLabel, emptyRegion, taskListText, quarterPageText, taskBlock,
  quarterOf, quarterPagePath, periodOfPath, removeBlocks, insertBlocks } = require("../../../core/personal-tasks");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { HistoryStore, observedItem, changedPair, changeKey, stable } = require("./history-store");
const { parse: parseLayout, serialize: serializeLayout, fold: foldLayout, merge: mergeLayout, node: layoutNode, MAX_NODES, STATE_NAME, STATE_EXTENSION } = require("./board-layout");
const { refusal, REASONS } = require("../../../core/task-graph");
const clone = value => JSON.parse(JSON.stringify(value));
const newId = () => randomUUID();
const TASK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Builds per-task records for personal task documents with block-level optimistic concurrency `heads`.
function personalTaskRecords(path, raw, properties, hashes) {
  if (!taskDocumentKind(properties)) return null;
  const parsed = parsePersonalTasks(raw), records = [];
  for (const task of parsed?.tasks || []) {
    const { data } = task, text = task.text.replace(/\r\n/g, "\n").replace(/\n$/, "");
    if (data.note && !safePath(data.note)) throw new Error("Personal task has an unsafe related-note path.");
    if (Buffer.byteLength(text, "utf8") > 65536) throw new Error("A task block exceeds 64 KiB.");
    const line = raw.slice(0, task.start).split("\n").length - 1;
    const blockHash = digest(text);
    records.push({
      id: data.id,
      kind: "task",
      nativeKind: "task",
      parentId: data.parentId || "",
      depth: 0,
      values: { ...data, description: task.description, rank: data.rank ?? line },
      source: {
        path, ...hashes,
        line, endLine: line + text.split("\n").length - 1,
        primaryLine: raw.slice(0, task.primaryStart).split("\n").length - 1,
        blockId: `orbit-${data.id}`,
        text, hash: blockHash, checkbox: task.checkbox, checkStatus: checkState(task.checkbox),
        managed: true, personal: true, stable: true, structure: "task", section: task.section, headings: [],
      },
      heads: [blockHash],
    });
  }
  const byId = new Map(records.map(record => [record.id, record]));
  for (const record of records) {
    const seen = new Set([record.id]); let parent = byId.get(record.parentId);
    while (parent) {
      if (seen.has(parent.id)) throw new Error("Task parents form a cycle.");
      seen.add(parent.id); record.depth++; parent = byId.get(parent.parentId);
    }
  }
  return records;
}

const scanVaultMarkdown = (path, raw) => scanMarkdown(path, raw, parseYaml, {
  taskRecords: personalTaskRecords,
  skipKinds: ["personal-tasks", "personal-board"],
});
// History: a change is appended FLUSH_DELAY_MS after the latest scan that changed what is pending, at most FLUSH_MAX_MS
// after the first such scan, and WRITE_FLUSH_MS after a write through Orbit.
const FLUSH_DELAY_MS = 60000, FLUSH_MAX_MS = 600000, WRITE_FLUSH_MS = 2000;
// Stored document paths are repaired this long after a rename, once Obsidian has rewritten the links in the task
// documents, or after a task's title changed (its subtasks' meta lines name it).
const REPAIR_DELAY_MS = 2500;
// Whiteboard position files: one over this size is not read, and a vault event of one is folded this much later.
const BOARD_FILE_BYTES = 4194304, BOARD_EVENT_MS = 300;
// Rollover of the task list (tidyTaskFiles): a pass at most once a day, when the task list is larger than 256 KiB or
// holds closed tasks untouched for 90 days; it moves closed subtrees untouched for 30 days.
const DAY_MS = 86400000, ROLL_EVERY_MS = DAY_MS, ROLL_BYTES = 262144, ROLL_STALE_MS = 90 * DAY_MS, ROLL_AGE_MS = 30 * DAY_MS, ROLL_RETRY_MS = 600000;
// Device-local files in the plugin folder: this device's state (the task list it used last, its last rollover pass) and
// its history baseline.
const LOCAL_STATE = "workspace.json", LOCAL_BASELINE = "history-baseline.json";
const primaryText = record => record.source.text.split("\n")[(record.source.primaryLine ?? record.source.line) - record.source.line] || "";
const parentOf = path => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
// When a task was created, for newest-first lists: [0, time] from `createdAt` or a timestamp rank, [1, rank] otherwise.
function createdKey(record) {
  const at = Date.parse(record?.values?.createdAt || ""), rank = Number(record?.values?.rank);
  if (Number.isFinite(at)) return [0, at];
  if (Number.isFinite(rank) && Math.abs(rank) >= 1e11) return [0, Math.abs(rank)];
  return [1, Number.isFinite(rank) ? rank : 0];
}
// The fields a task write may set: the task fields of the block, and `description` for its content region.
const PATCH_FIELDS = Object.freeze(["title", "description", "status", "priority", "due", "labels", "project", "cycle", "parentId", "related", "blockedBy", "links", "note", "rank", "archived"]);
function validateTaskPatch(patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch) || Object.keys(patch).some(key => !PATCH_FIELDS.includes(key))) throw new Error("Unsupported native task field.");
  // Linked documents: up to 20 distinct vault-relative Markdown paths.
  if (patch.links !== undefined && (!Array.isArray(patch.links) || patch.links.length > 20 || patch.links.some(path => !safePath(path)) || new Set(patch.links).size !== patch.links.length)) throw new Error("Link up to 20 distinct Markdown notes.");
  for (const key of ["title", "description", "project", "cycle", "due", "note"]) if (patch[key] !== undefined && (typeof patch[key] !== "string" || patch[key].length > (key === "description" ? 10000 : 1024) || patch[key].includes("\0"))) throw new Error(`Invalid ${key}.`);
  if (patch.title !== undefined && (!patch.title.trim() || patch.title.length > 300 || /[\r\n]/.test(patch.title))) throw new Error("Enter a title of 1–300 characters on one line.");
  if (patch.status !== undefined && !STATUSES.includes(patch.status)) throw new Error("Unknown status.");
  if (patch.priority !== undefined && !PRIORITIES.includes(patch.priority)) throw new Error("Unknown priority.");
  if (patch.parentId !== undefined && patch.parentId !== "" && !TASK_ID.test(patch.parentId)) throw new Error("Invalid parentId.");
  if (patch.rank !== undefined && !Number.isFinite(patch.rank)) throw new Error("Invalid rank.");
  if (patch.archived !== undefined && typeof patch.archived !== "boolean") throw new Error("Invalid archived value.");
  if (patch.related !== undefined && (!Array.isArray(patch.related) || patch.related.length > 100 || patch.related.some(id => typeof id !== "string" || !TASK_ID.test(id)) || new Set(patch.related).size !== patch.related.length)) throw new Error("Relate up to 100 distinct tasks.");
  for (const key of ["labels", "blockedBy"]) if (patch[key] !== undefined && (!Array.isArray(patch[key]) || patch[key].length > 100 || patch[key].some(v => typeof v !== "string" || v.length > 100))) throw new Error(`Invalid ${key}.`);
  if (patch.note && !safePath(patch.note)) throw new Error("Use a safe Markdown related-note path.");
  if (patch.due && (!/^\d{4}-\d\d-\d\d$/.test(patch.due) || Number.isNaN(Date.parse(patch.due)) || new Date(patch.due).toISOString().slice(0, 10) !== patch.due)) throw new Error("Use a valid YYYY-MM-DD due date.");
}
class WorkspaceService {
  constructor(plugin) {
    this.version = 1; this.plugin = plugin; this.app = plugin.app; this.started = false; this.disposed = false;
    // The scan scope (Orbit/data/scope.json, else the whole vault) and why it cannot be used ("" when it can).
    this.scope = clone(DEFAULT_SCOPE); this.scopeError = ""; this.scopeLoad = 0;
    // The index: records by ID, the content digest of each indexed note by path, and each indexed note's document
    // ({ source: { path, documentHash, editorHash }, file }). `parsed` reuses a note's parse while it is unchanged.
    this.records = new Map(); this.files = new Map(); this.documents = new Map(); this.parsed = null;
    // The task documents the last scan read (the task list and the quarter pages), the task list among them ("" while
    // there is none) and the quarter pages by quarter.
    this.personalPaths = new Set(); this.taskList = ""; this.quarterPages = new Map();
    this.diagnostics = []; this.running = null; this.pending = false; this.queue = Promise.resolve(); this.movedPaths = null;
    // What views read. `revision` rises only when the records, the documents, the quarantined notes or the diagnostics
    // really changed, and `orbit-workspace:changed` fires only then (publish). stateKey is the signature of the sources
    // behind the records; `settled` says that the last scan's history comparison succeeded. recordsRevision is the
    // narrower number: it rises only when the records or the quarantined notes changed.
    this.revision = 0; this.recordsRevision = 0; this.stateKey = ""; this.itemsKey = ""; this.shown = ""; this.relationKey = ""; this.settled = false;
    // Notes that could not be indexed, by path: { message, since }. Their last good records stay; only they refuse writes.
    this.quarantine = new Map();
    // Vault creates, deletes and renames seen: where a record's linked documents are is found again after one.
    this.vaultGeneration = 0; this.relationMemo = new WeakMap(); this.projections = new WeakMap();
    this.repairTimer = null; this.parentTitles = null;
    // History: the reader and appender, this device's baseline ({ scope, items }: the recorded fields of every item it saw
    // last), the pending flush, whether the next scan follows a write through Orbit, and items whose next change goes into
    // the baseline without a line (tasks carried over by importLegacy).
    this.historyStore = new HistoryStore(this.app.vault.adapter, { device: () => this.deviceId(), logger: plugin.logger });
    this.baseline = undefined; this.flushPlan = null; this.flushing = null; this.wrote = false; this.quiet = new Set();
    // This device's state: the task list it used last and the time of its last rollover pass.
    this.local = { taskList: "", rolledAt: 0 };
  }
  // A device-local file in the plugin's folder: never part of the vault's notes.
  localFile(name) {
    const dir = this.plugin.manifest?.dir || `${this.app.vault.configDir || ".obsidian"}/plugins/orbit-personal`;
    return `${dir}/${name}`;
  }
  deviceId() { try { const id = this.plugin.deviceId?.(); return typeof id === "string" && id ? id : null; } catch { return null; } }
  enqueue(operation) { const result = this.queue.then(operation); this.queue = result.catch(() => {}); return result; }
  physical(path) { try { assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), path); return true; } catch { return false; } }
  // Whether a note is read for checkboxes: inside the scope and not one of Obsidian's excluded files.
  scoped(path) { return inScope(path, this.scope) && !archivedPath(path, this.app) && this.physical(path); }
  // Whether Orbit reads and writes `path`: a task document it indexed, or a note of the scan scope.
  allowedSource(path) {
    if (typeof path !== "string" || !safePath(path)) return false;
    return this.personalPaths.has(path) ? this.physical(path) : this.scoped(path);
  }
  // The task list's path, or the place where the first task creates it.
  taskListPath() { return this.taskList || place("tasks"); }
  // Records as consumers see them: a task's linked documents at their current paths (see follow()). Every call hands out
  // its own copies; the index keeps one object per record and never copies it for a scan.
  get(id) { const record = this.records.get(id); return record ? this.view(record) : null; }
  list() { const result = []; for (const record of this.records.values()) result.push(this.view(record)); return result; }
  // Whether the index holds `id`, without copying the record.
  has(id) { return this.records.has(id); }
  // The notes that could not be indexed: [{ path, message, since }]. Everything else stays readable and writable.
  quarantined() { return [...this.quarantine].map(([path, entry]) => ({ path, message: entry.message, since: entry.since })); }
  // Raises the revision and tells the views, only when what they read changed (always with `force`: a change that the
  // sources' signatures do not show, such as a dropped source or a document that moved).
  publish(force = false) {
    const shown = `${this.stateKey}\0${stable(this.diagnostics)}`;
    if (!force && shown === this.shown) return false;
    this.shown = shown; this.revision++; this.app.workspace.trigger("orbit-workspace:changed"); return true;
  }
  // Where a document stored as `path` lives now. While `path` exists, there. Otherwise `hint` ({ target, path } from
  // metaHints) tells where the task's readable meta line points: when Obsidian rewrote that link after a rename or a
  // move (its target is no longer the stored path) and it resolves to a note, that note is the document. A deleted
  // document keeps its path.
  follow(path, hint = null) {
    if (typeof path !== "string" || !path) return path;
    const vault = this.app.vault;
    if (vault.getAbstractFileByPath(path)) return path;
    const to = hint?.path;
    return to && to !== path && hint.target !== path && safePath(to) && !archivedPath(to, this.app) && vault.getAbstractFileByPath(to) ? to : path;
  }
  // The documents that a task's meta line links ("文档：[name](target) · …"), in order: { target (decoded, as written),
  // path (as Obsidian resolves it from the task document now, "" when it cannot) }. The line lists the task's `links` in
  // their stored order.
  metaHints(text, sourcePath) {
    const line = String(text || "").split(/\r?\n/).find(row => /<!-- orbit-meta -->\s*$/.test(row)), start = line ? line.indexOf("文档：") : -1;
    if (start < 0 || typeof this.app.metadataCache?.getFirstLinkpathDest !== "function") return [];
    const paths = [], pattern = /\s*(?:·\s*)?\[(?:\\.|[^\]\\])*\]\((<[^>\r\n]*>|[^)\s]*)\)/y;
    pattern.lastIndex = start + "文档：".length;
    for (let match; (match = pattern.exec(line));) {
      let target = (match[1].startsWith("<") ? match[1].slice(1, -1) : match[1]).split("#")[0];
      try { target = decodeURIComponent(target); } catch { /* Keep the raw target. */ }
      let file = null;
      try { file = target ? this.app.metadataCache.getFirstLinkpathDest(target, sourcePath) : null; } catch { file = null; }
      paths.push({ target, path: typeof file?.path === "string" ? file.path : "" });
    }
    return paths;
  }
  followLinks(links, hints = []) {
    return [...new Set(links.map((path, index) => this.follow(path, hints.length === links.length ? hints[index] : null)))];
  }
  // Where a task's linked documents live now: found once per record, and again only after a vault create, delete or
  // rename. null for a record that links no document, which is most of them.
  relations(record) {
    const links = record?.source?.personal && Array.isArray(record.values?.links) && record.values.links.length > 0;
    if (!links) return null;
    const key = this.vaultGeneration, cached = this.relationMemo.get(record);
    if (cached?.key === key) return cached;
    const found = { key, links: this.followLinks(record.values.links, this.metaHints(record.source.text, record.source.path)) };
    this.relationMemo.set(record, found);
    return found;
  }
  // A copy of an index record as consumers see it, with its documents at their current paths.
  view(record) {
    const copy = clone(record), moved = this.relations(record);
    if (moved) copy.values.links = [...moved.links];
    return copy;
  }
  // One string for where every record's documents live now; it changes when a rename changed what consumers read.
  relationSignature() {
    const rows = [];
    for (const record of this.records.values()) { const moved = this.relations(record); if (moved) rows.push([record.id, moved.links]); }
    return stable(rows);
  }
  // The recorded fields of an index record (history-store.js observedItem) with its documents where they live now:
  // { item, text } (text is key-order independent JSON, for comparing). Computed once per record, and again after a
  // vault change only for a task that links documents.
  projection(record) {
    const moved = this.relations(record), key = moved ? moved.key : -1, cached = this.projections.get(record);
    if (cached?.key === key) return cached;
    const item = observedItem(moved ? { ...record, values: { ...record.values, links: moved.links } } : record);
    const found = { key, item, text: stable(item) };
    this.projections.set(record, found);
    return found;
  }
  // The stored links of one task that moved: { links }, or null. `hints` are the meta line's documents (metaHints).
  staleRelations(data, hints = []) {
    if (!Array.isArray(data?.links) || !data.links.length) return null;
    const links = this.followLinks(data.links, hints);
    return stable(links) !== stable(data.links) ? { links } : null;
  }
  // includeArchived also returns records flagged `archived`. Newest first: by `createdAt`, else a timestamp rank, else
  // the higher rank; records without either keep their order. Other keys of the filter are ignored.
  query({ status = "", kind = "", text = "", includeArchived = false } = {}) {
    return this.list().filter(r => (!status || r.values.status === status) && (!kind || r.nativeKind === kind)
      && (includeArchived || !r.values.archived) && (!text || `${r.values.title} ${r.source.path}`.toLowerCase().includes(text.toLowerCase())))
      .map((record, index) => ({ record, index, key: createdKey(record) }))
      .sort((a, b) => a.key[0] - b.key[0] || b.key[1] - a.key[1] || a.index - b.index)
      .map(item => item.record);
  }
  async start() {
    const vault = this.app.vault, scopePath = () => place("scope"), reloadScope = () => { void this.loadScope().then(() => this.schedule()).catch(() => {}); };
    this.plugin.registerEvent(vault.on("create", file => {
      if (this.disposed) return;
      this.vaultChanged(file.path);
      if (file.path === scopePath()) { reloadScope(); return; }
      if (this.allowedSource(file.path)) this.schedule();
    }));
    this.plugin.registerEvent(vault.on("modify", file => {
      if (this.disposed) return;
      this.boardFileChanged(file.path);
      if (file.path === scopePath()) { reloadScope(); return; }
      if (this.allowedSource(file.path)) this.schedule();
    }));
    this.plugin.registerEvent(vault.on("delete", file => {
      if (this.disposed) return;
      this.vaultChanged(file.path);
      if (file.path === scopePath()) { reloadScope(); return; } // Without the file the scope is the whole vault again.
      // A deleted source, or the first half of a synced move, leaves the index at once.
      if (this.dropSource(file.path) || this.allowedSource(file.path)) this.schedule();
    }));
    this.plugin.registerEvent(vault.on("rename", (file, oldPath) => {
      if (this.disposed) return;
      this.vaultChanged(file.path); this.vaultChanged(oldPath);
      if (oldPath === scopePath() || file.path === scopePath()) { reloadScope(); return; }
      if (hiddenPath(oldPath) && hiddenPath(file.path)) return; // Dot folders hold tool data, never notes.
      this.followRename(oldPath, file.path);
      // Documents that tasks link may have moved: views read them at their new paths, and the task documents are repaired.
      const relations = this.relationSignature();
      if (relations !== this.relationKey) { this.relationKey = relations; this.recordsRevision++; this.publish(true); }
      this.scheduleRepair();
      // A move out of the scope, into Obsidian's excluded files or into a hidden folder drops the old records at once.
      if (this.allowedSource(Array.isArray(file.children) ? `${file.path}/orbit-scope-probe.md` : file.path)) { this.schedule(); return; }
      if (this.dropSource(oldPath)) this.schedule();
    }));
    // A note that becomes a task document, or stops being one, by its properties.
    this.plugin.registerEvent(this.app.metadataCache.on("changed", (file, _data, cache) => {
      if (this.disposed || typeof file?.path !== "string") return;
      if (Boolean(taskDocumentKind(cache?.frontmatter)) !== this.personalPaths.has(file.path)) this.schedule();
    }));
    await this.loadLocal();
    this.started = true;
    await this.loadScope();
    await this.scan();
    // Once per session: this device's history files of months long past go.
    void this.historyStore.prune().catch(error => this.plugin.logger?.warn?.("history.prune-failed", { error: error?.message }));
  }
  // A vault create, delete or rename: where a record's documents are may have changed, and a change in the history
  // folder means the reader's listing is out of date.
  vaultChanged(path) {
    this.vaultGeneration++;
    if (typeof path === "string" && within(path, place("history"))) this.historyStore.invalidate();
    this.boardFileChanged(path);
  }
  // A task document renamed or moved (alone or with its folder) stays a task document at its new path, and the task list
  // that this device used stays the one it uses.
  followRename(oldPath, newPath) {
    const moved = path => within(path, oldPath) ? `${newPath}${path.slice(oldPath.length)}` : path;
    let local = false;
    this.personalPaths = new Set([...this.personalPaths].map(moved));
    if (this.taskList) this.taskList = moved(this.taskList);
    if (this.local.taskList && moved(this.local.taskList) !== this.local.taskList) { this.local.taskList = moved(this.local.taskList); local = true; }
    this.quarterPages = new Map([...this.quarterPages].map(([period, path]) => [period, moved(path)]));
    if (local) void this.saveLocal();
  }
  // Removes every record, signature and document under oldPath without waiting for the debounced scan.
  dropSource(oldPath) {
    if (typeof oldPath !== "string" || !oldPath || hiddenPath(oldPath)) return false;
    const gone = path => within(path, oldPath);
    this.movedPaths?.add(oldPath); // A scan already in flight must not restore it.
    const paths = [...new Set([...this.files.keys(), ...this.documents.keys()])].filter(gone);
    const ids = [...this.records.values()].filter(record => gone(record.source.path)).map(record => record.id);
    if (!paths.length && !ids.length) return false;
    for (const id of ids) this.records.delete(id);
    for (const path of paths) { this.files.delete(path); this.documents.delete(path); }
    for (const path of [...this.quarantine.keys()]) if (gone(path)) this.quarantine.delete(path);
    linkChildren([...this.records.values()]);
    // The sources' signature no longer describes the records, so the next scan builds and publishes them again.
    this.stateKey = ""; this.itemsKey = ""; if (ids.length) this.recordsRevision++;
    this.publish(true);
    return true;
  }
  fail(error) { this.diagnostics = [error.message]; this.publish(); }
  schedule() {
    if (this.disposed || !this.started) return;
    clearTimeout(this.timer); this.timer = setTimeout(() => { void this.scan().catch(e => this.fail(e)); }, 900);
  }
  // Reads the scan scope: Orbit/data/scope.json, or the whole vault while it does not exist. A file that cannot be used
  // stops scanning and writing until it is repaired or removed.
  async loadScope() {
    const generation = ++this.scopeLoad;
    this.scopeError = t("Orbit is reading the scan scope. Try again in a moment.");
    try {
      const path = place("scope"), adapter = this.app.vault.adapter;
      assertPhysicalPath(adapter.getBasePath?.(), path);
      const next = await adapter.exists(path) ? validateScope(JSON.parse(await adapter.read(path))) : clone(DEFAULT_SCOPE);
      if (generation !== this.scopeLoad) return;
      const moved = stable(this.scope) !== stable(next);
      this.scope = next; this.scopeError = "";
      // Which pages wait for review follows the scope: listeners of the review list ask again (no path: all of it).
      if (moved) this.app.workspace.trigger("orbit-reviews:changed");
    } catch (error) {
      if (generation !== this.scopeLoad) return;
      this.scopeError = t("The scan scope in {path} cannot be used: {error}", { path: place("scope"), error: t(error.message) });
      this.fail(new Error(this.scopeError)); throw new Error(this.scopeError);
    }
  }
  // Sets the scan scope ({ watchedFolders?, excludedFolders? }: vault-relative folders, "" for the whole vault), writes
  // Orbit/data/scope.json and scans. Resolves with the scope as stored.
  async configure(scope) {
    // Also while the scope file cannot be used (scopeError): writing a valid one is how the person repairs it.
    if (this.disposed || this.plugin.disposed) throw new Error(t("Orbit Personal is not running. Enable it and try again."));
    if (!this.started) throw new Error(t("Orbit Personal is starting. Try again in a moment."));
    const next = validateScope({ version: 1, watchedFolders: this.scope.watchedFolders, excludedFolders: this.scope.excludedFolders, ...scope });
    const path = place("scope"), adapter = this.app.vault.adapter, stored = { version: 1, watchedFolders: next.watchedFolders, excludedFolders: next.excludedFolders };
    assertPhysicalPath(adapter.getBasePath?.(), path);
    await this.ensureFolder(parentOf(path));
    await adapter.write(path, `${JSON.stringify(stored, null, 2)}\n`);
    await this.loadScope(); await this.scan();
    return clone(stored);
  }
  async ensureFolder(path) {
    assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), `${path}/probe.md`);
    let prefix = "";
    for (const part of path.split("/")) {
      prefix = prefix ? `${prefix}/${part}` : part;
      if (!await this.app.vault.adapter.exists(prefix)) {
        try { await this.app.vault.createFolder(prefix); } catch (e) { if (!await this.app.vault.adapter.exists(prefix)) throw e; }
      }
    }
  }
  assertWrite() {
    if (this.disposed || this.plugin.disposed) throw new Error(t("Orbit Personal is not running. Enable it and try again."));
    if (!this.started) throw new Error(t("Orbit Personal is starting. Try again in a moment."));
    if (this.scopeError) throw new Error(this.scopeError);
  }
  scan() {
    if (this.disposed || !this.started) return Promise.resolve();
    if (this.running) { this.pending = true; return this.running; }
    this.running = (async () => {
      do { this.pending = false; await this.scanOnce(); } while (this.pending && !this.disposed);
    })().catch(error => { this.fail(error); throw error; }).finally(() => { this.running = null; });
    return this.running;
  }
  async scanOnce() {
    const span = this.plugin.logger?.span?.("workspace.scan");
    try { return await this.scanSources(); }
    catch (error) { this.plugin.logger?.warn?.("workspace.scan-failed", { error: error?.message }); throw error; }
    finally { span?.end({ files: this.files.size, items: this.records.size, quarantined: this.quarantine.size }); }
  }
  // Whether a note may be a task document: its properties say so in Obsidian's index, it was one at the last scan, it is
  // the task list this device used, or it sits at the default place of the task list. Its own text decides.
  taskCandidate(file) {
    const path = file.path;
    if (!safePath(path)) return false;
    if (this.personalPaths.has(path) || path === place("tasks") || path === this.local.taskList) return true;
    try { return Boolean(taskDocumentKind(this.app.metadataCache.getFileCache(file)?.frontmatter)); } catch { return false; }
  }
  async scanSources() {
    if (this.scopeError) throw new Error(this.scopeError);
    const generation = this.scopeLoad;
    const scopeChanged = () => Boolean(this.scopeError) || generation !== this.scopeLoad;
    const checkScope = () => { if (scopeChanged()) throw new Error(this.scopeError || "Watched scope changed during scanning. Refresh before continuing."); };
    // Sources deleted or moved away while this scan runs stay dropped in its result, without a diagnostic.
    const moved = this.movedPaths = new Set(), left = path => [...moved].some(prefix => within(path, prefix));
    const vault = this.app.vault, markdown = vault.getMarkdownFiles();
    // Task documents first, wherever they are, then the notes of the scope: a task ID that a note repeats (a copied
    // block) quarantines that note, never the task list.
    const documents = markdown.filter(file => this.taskCandidate(file)), candidates = new Set(documents);
    const notes = markdown.filter(file => !candidates.has(file) && this.scoped(file.path));
    if (notes.length > this.scope.maxFiles) throw new Error("Watched scope exceeds 5000 notes. Narrow the folders before scanning.");
    // Incremental: a note whose size and times in Obsidian's index are unchanged since its last clean parse reuses that
    // parse without being read again, and the index reuses its records as they are. A note that failed is read and
    // parsed again on every scan, so its message stays exact.
    const parsed = this.parsed ||= new Map(), listed = new Set([...documents, ...notes].map(file => file.path));
    for (const path of [...parsed.keys()]) if (!listed.has(path)) parsed.delete(path);
    // One note that cannot be indexed never stops the scan: it is quarantined (`failed`: path → { stage, message }), its
    // last good records stay, and only writes to it are refused (assertSourceEditor).
    const entries = [], failed = new Map();
    for (const file of [...documents, ...notes]) {
      if (this.disposed) return;
      checkScope();
      const path = file.path;
      try {
        if (file.stat.size > this.scope.maxFileBytes) throw new Error("Source exceeds 1 MiB; narrow or split it.");
        // Without a modification time (synthetic adapters) nothing is reused.
        const stampOf = () => Number.isFinite(file.stat?.mtime) && file.stat.mtime > 0 ? `${file.stat.size}:${file.stat.mtime}:${file.stat.ctime}` : null;
        const stamp = stampOf(), earlier = stamp ? parsed.get(path) : null;
        let parse = earlier?.stamp === stamp ? earlier : null;
        if (!parse) {
          parsed.delete(path);
          const raw = await vault.read(file); checkScope();
          if (file.path !== path || vault.getAbstractFileByPath(path) !== file) throw new Error("Source moved or was replaced during scanning; refresh the scope.");
          if (Buffer.byteLength(raw, "utf8") > this.scope.maxFileBytes) throw new Error("Source exceeds 1 MiB; narrow or split it.");
          const properties = splitFrontmatter(raw, parseYaml).properties;
          parse = { stamp, kind: taskDocumentKind(properties), period: typeof properties.orbit_period === "string" ? properties.orbit_period : "",
            records: scanVaultMarkdown(path, raw), document: { ...this.documentSnapshot(path, raw), file }, signature: digest(raw) };
          // A note read while its stamp changed is parsed again next time.
          if (stamp && stampOf() === stamp) parsed.set(path, parse);
        } else if (vault.getAbstractFileByPath(path) !== file) throw new Error("Source moved or was replaced during scanning; refresh the scope.");
        if (parse.document.file !== file) parse.document = { ...parse.document, file };
        // A candidate that turned out to be another note is read only when the scope holds it.
        if (candidates.has(file) && !parse.kind && !this.scoped(path)) continue;
        entries.push({ path, parse, mtime: file.stat?.mtime || 0 });
      } catch (e) {
        if (scopeChanged()) throw e; // The scope's problem, not this note's.
        parsed.delete(path); if (!left(path)) failed.set(path, { stage: "parse", message: e.message });
      }
    }
    // The task list: the one this scan or this device used before, else the newest. Other task lists are not read, and
    // one issue names them. A task list that cannot be read now keeps its place (its last good tasks stay below).
    const lists = entries.filter(entry => entry.parse.kind === "list");
    let chosen = [this.taskList, this.local.taskList].find(path => path && lists.some(entry => entry.path === path))
      || [...lists].sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path))[0]?.path || "";
    if (this.taskList && failed.has(this.taskList)) chosen = this.taskList;
    const ignored = lists.filter(entry => entry.path !== chosen).map(entry => entry.path);
    const used = entries.filter(entry => entry.parse.kind !== "list" || entry.path === chosen);
    this.taskList = chosen;
    this.personalPaths = new Set([...used.filter(entry => entry.parse.kind).map(entry => entry.path), ...[...failed.keys()].filter(path => this.personalPaths.has(path) || path === chosen)]);
    this.quarterPages = new Map();
    for (const entry of used) if (entry.parse.kind === "quarter" && entry.parse.period && !this.quarterPages.has(entry.parse.period)) this.quarterPages.set(entry.parse.period, entry.path);
    if (lists.length === 1 && chosen !== this.local.taskList) await this.rememberTaskList(chosen);
    this.plugin.setIssue?.("task-lists", ignored.length ? new Error(t("Orbit reads the task list {path}. These notes are task lists too and are not read: {paths}. Move their tasks into one list, or remove orbit_kind: tasks from their properties.", { path: chosen, paths: ignored.join(", ") })) : null);
    // The signature of everything the records come from: the task list chosen, each indexed note's content in scan order,
    // and each quarantined note with its message and the content its last good records came from. `itemsOnly` leaves out
    // the notes that hold no item: the signature of the records alone (recordsRevision).
    const context = stable([chosen, ignored]);
    const signature = itemsOnly => digest(`${context}\0${used.filter(entry => !failed.has(entry.path) && !left(entry.path) && (!itemsOnly || entry.parse.records.length)).map(entry => `${entry.path}\0${entry.parse.signature}`).join("\0")}\0\0${
      [...failed].filter(([path]) => !left(path)).map(([path, problem]) => `${path}\0${problem.message}\0${this.files.get(path) || ""}`).join("\0")}`);
    // The same sources as the last scan, and nothing quarantined then or now: the index stands.
    const same = !failed.size && !this.quarantine.size && signature(false) === this.stateKey;
    if (!same) {
      const next = new Map(), signatures = new Map(), documents = new Map();
      // Puts a note in quarantine: its records of this scan leave, its last good records return (never over an ID that
      // another note holds now), with the signature and the document they came from.
      const quarantine = (path, stage, message) => {
        failed.set(path, { stage, message });
        for (const [id, record] of next) if (record.source.path === path) next.delete(id);
        for (const record of this.records.values()) if (record.source.path === path && !next.has(record.id)) next.set(record.id, record);
        if (this.files.has(path)) signatures.set(path, this.files.get(path)); else signatures.delete(path);
        if (this.documents.has(path)) documents.set(path, this.documents.get(path)); else documents.delete(path);
      };
      // Index the active task list before quarter pages and regular notes so a duplicate ID in an archive never quarantines the live list.
      const rankUsed = entry => entry.path === chosen || entry.parse.kind === "list" ? 0 : entry.parse.kind ? 1 : 2;
      for (const { path, parse } of [...used].sort((a, b) => rankUsed(a) - rankUsed(b))) {
        // An ID that an earlier note already holds quarantines the later note only.
        const clash = parse.records.find(record => next.has(record.id));
        if (clash) { failed.set(path, { stage: "duplicate-id", message: `Duplicate task/block ID ${clash.id}. Keep both sources and resolve the ID before editing.` }); continue; }
        for (const record of parse.records) next.set(record.id, record);
        if (next.size > 10000) throw new Error("More than 10000 indexed items; narrow the watched folders.");
        signatures.set(path, parse.signature); documents.set(path, parse.document);
      }
      for (const [path, problem] of [...failed]) quarantine(path, problem.stage, problem.message);
      // Parent chains of tasks across notes: a cycle quarantines the note of the task that has it, and the pass starts
      // again, because other chains may run through that note. A parent that is gone (its note was deleted or left the
      // scope) leaves the task at the top.
      const depths = new Map();
      for (let again = true; again;) {
        again = false; depths.clear();
        for (const record of next.values()) {
          if (!record.source.personal || failed.has(record.source.path)) continue;
          const seen = new Set([record.id]); let parentId = record.values.parentId || "", depth = 0, cycle = false;
          while (parentId) {
            if (seen.has(parentId)) { cycle = true; break; }
            seen.add(parentId);
            const parent = next.get(parentId);
            if (!parent) break;
            depth++; parentId = parent.values.parentId || "";
          }
          if (cycle) { quarantine(record.source.path, "parent", "task parents form a cycle."); again = true; break; }
          depths.set(record, depth);
        }
      }
      // A note that indexes again is writable again, also for the reconciliation below.
      for (const path of [...this.quarantine.keys()]) if (!failed.has(path)) this.quarantine.delete(path);
      // A task's checkbox and its status are reconciled when one of them changed in the note (a checkbox ticked by hand, a
      // status edited in the JSON): the block moves to the section of its status. A first observation does not guess
      // which side won a disagreement that was already there.
      const disagreements = new Map();
      for (const record of next.values()) {
        const before = this.records.get(record.id);
        if (!record.source.personal || !before || before === record || failed.has(record.source.path) || disagreements.has(record.source.path)
          || before.source.documentHash === record.source.documentHash || left(record.source.path)) continue;
        const checkboxChanged = record.source.checkbox !== before.source.checkbox;
        const propertyChanged = record.values.status !== before.values.status;
        if (checkboxChanged && propertyChanged && (record.values.status === "done") !== (record.source.checkStatus === "done")) {
          disagreements.set(record.source.path, "checkbox and status changed incompatibly; review both values."); continue;
        }
        const completionMismatch = (record.values.status === "done") !== (record.source.checkStatus === "done");
        const reposition = propertyChanged && record.source.section !== record.values.status;
        if ((checkboxChanged !== propertyChanged && completionMismatch) || reposition) {
          try {
            const desired = checkboxChanged && !propertyChanged && completionMismatch ? record.source.checkStatus : record.values.status;
            await this.writeTask(record, { status: desired });
            this.pending = true; return;
          } catch (e) { disagreements.set(record.source.path, e.message); }
        }
      }
      for (const [path, message] of disagreements) quarantine(path, "reconcile", message);
      for (const [id, record] of next) if (left(record.source.path)) next.delete(id);
      for (const path of [...signatures.keys()]) if (left(path)) { signatures.delete(path); documents.delete(path); }
      for (const path of [...failed.keys()]) if (left(path)) failed.delete(path);
      checkScope();
      const key = signature(false), itemsKey = signature(true), since = new Date().toISOString();
      // From here to the swap nothing waits, so no reader sees half of a scan.
      for (const [record, depth] of depths) if (next.get(record.id) === record) { record.depth = depth; record.parentId = record.values.parentId || ""; }
      linkChildren([...next.values()]); // Children and progress span notes: subtasks of checkboxes and nested checkboxes.
      for (const [path, problem] of failed) if (!this.quarantine.has(path)) this.plugin.logger?.warn?.("workspace.quarantined", { path, stage: problem.stage });
      this.records = next; this.files = signatures; this.documents = documents; this.stateKey = key;
      if (itemsKey !== this.itemsKey) { this.itemsKey = itemsKey; this.recordsRevision++; }
      this.quarantine = new Map([...failed].map(([path, problem]) => [path, { message: problem.message, since: this.quarantine.get(path)?.since || since }]));
      this.relationKey = this.relationSignature();
      // The first scan, and any scan that sees a parent task's title change, repairs the task documents.
      const titles = stable([...new Set([...next.values()].filter(record => record.source.personal && record.values.parentId).map(record => record.values.parentId))].sort().map(id => [id, next.get(id)?.values.title ?? null]));
      if (titles !== this.parentTitles) this.scheduleRepair();
      this.parentTitles = titles;
      // A task reopened in a quarter page returns to the task list in the repair slot.
      if (chosen && [...next.values()].some(record => record.source.personal && record.source.path !== chosen && !["done", "canceled"].includes(record.values.status))) this.scheduleRepair();
    }
    this.diagnostics = [];
    // An unchanged index needs no comparison with the baseline, unless the last one failed or a flush waits.
    if (!same || !this.settled || this.flushPlan) {
      try { await this.persistIndex(); this.settled = true; } catch (e) { this.settled = false; this.historyFailed(e); }
    }
    this.publish();
  }
  // ---- History (history-store.js) ----
  // This device compares each scan with its baseline (a device-local file: the recorded fields of every item it saw last)
  // and appends what changed to its own history file, after a pause (scheduleFlush). A device without a baseline, or one
  // taken with another scope (items then appear or leave because of the scope, not because they changed), takes the
  // current scan as its baseline and records nothing.
  scopeKey() { return stable([this.scope.watchedFolders, this.scope.excludedFolders]); }
  async persistIndex() {
    if (this.flushing) await this.flushing.catch(() => {}); // Never compare against a baseline that a flush is moving.
    if (this.baseline === undefined) this.baseline = await this.readBaseline();
    const soon = this.wrote; this.wrote = false;
    if (!this.baseline || this.baseline.scope !== this.scopeKey()) { this.cancelFlush(); await this.writeBaseline(new Map(this.records)); return; }
    const plan = this.observation(this.baseline, this.records);
    if (!plan.changed.length) { this.cancelFlush(); return; } // A change and its reversal leave nothing to record.
    this.scheduleFlush(plan.signature, soon);
  }
  // This device's baseline, or null (none yet, or one that cannot be read: it is derived, so the next write replaces it).
  async readBaseline() {
    const adapter = this.app.vault.adapter, path = this.localFile(LOCAL_BASELINE);
    try {
      if (!await adapter.exists(path)) return null;
      const stored = JSON.parse(await adapter.read(path));
      if (stored?.v !== 1 || typeof stored.scope !== "string" || !Array.isArray(stored.items)) return null;
      return { scope: stored.scope, items: new Map(stored.items.filter(entry => typeof entry?.id === "string" && entry.item && typeof entry.item === "object")
        .map(entry => [entry.id, { item: entry.item, text: stable(entry.item), stable: entry.stable !== false }])) };
    } catch { return null; }
  }
  // Writes `records` (a Map of index records) as this device's baseline.
  async writeBaseline(records) {
    const adapter = this.app.vault.adapter, path = this.localFile(LOCAL_BASELINE), folder = parentOf(path);
    const text = JSON.stringify({ v: 1, at: new Date().toISOString(), scope: this.scopeKey(),
      items: [...records.values()].map(record => ({ id: record.id, stable: record.source?.stable !== false, item: this.projection(record).item })) });
    if (typeof adapter.mkdir === "function" && !await adapter.exists(folder)) await adapter.mkdir(folder);
    await adapter.write(path, `${text}\n`);
    const stored = JSON.parse(text); // Its own objects: the index's records change with the next scan.
    this.baseline = { scope: stored.scope, items: new Map(stored.items.map(entry => [entry.id, { item: entry.item, text: stable(entry.item), stable: entry.stable }])) };
    for (const id of records.keys()) this.quiet.delete(id); // Carried tasks are in the baseline now.
  }
  // The IDs whose recorded fields differ between the baseline and `records`, and a signature of what they are now.
  observation(baseline, records) {
    const changed = [];
    for (const [id, old] of baseline.items) { const now = records.get(id); if (!now || old.text !== this.projection(now).text) changed.push(id); }
    for (const id of records.keys()) if (!baseline.items.has(id)) changed.push(id);
    return { changed, signature: stable(changed.map(id => [id, records.has(id) ? this.projection(records.get(id)).text : null])) };
  }
  // Appends the lines of what changed since the baseline, then moves the baseline to the index as it is now.
  async commitHistory() {
    const records = new Map(this.records), baseline = this.baseline; // One view of the index for the whole write.
    if (!baseline || baseline.scope !== this.scopeKey()) { await this.writeBaseline(records); return; }
    const plan = this.observation(baseline, records);
    if (!plan.changed.length) return;
    const at = new Date().toISOString(), lines = [];
    for (const id of plan.changed) {
      if (this.quiet.has(id)) continue;
      const before = baseline.items.get(id), record = records.get(id), after = record ? this.projection(record).item : null;
      // A checkbox without a block ID gets a new ID when its text is edited, so its appearance or removal would read as
      // another checkbox's: it is recorded only while its ID holds.
      if (!before && record.source?.stable === false) continue;
      if (!after && before.stable === false) continue;
      if (before && after) { const [left, right] = changedPair(before.item, after); lines.push({ v: 1, at, id, event: "changed", before: left, after: right }); }
      else if (after) lines.push({ v: 1, at, id, event: "created", after });
      else lines.push({ v: 1, at, id, event: "removed", before: before.item });
    }
    if (lines.length && this.deviceId()) {
      // A change that another device recorded already (its line arrived with the change) is not written again.
      let latest = new Map();
      try { latest = await this.historyStore.latest(lines.map(line => line.id)); } catch (error) { this.plugin.logger?.warn?.("history.read-failed", { error: error?.message }); }
      const fresh = lines.filter(line => !latest.has(line.id) || changeKey(latest.get(line.id)) !== changeKey(line));
      if (fresh.length) await this.historyStore.append(fresh);
    } else if (lines.length) this.plugin.logger?.warn?.("history.no-device", { lines: lines.length });
    await this.writeBaseline(records);
    this.plugin.setIssue?.("history", null);
  }
  scheduleFlush(signature, soon = false) {
    const pending = this.flushPlan, generation = this.scopeLoad, same = pending?.generation === generation;
    if (!soon && same && pending.signature === signature) return; // Nothing new since the last scan.
    const now = Date.now(), first = same ? pending.first : now;
    clearTimeout(pending?.timer);
    const delay = soon ? WRITE_FLUSH_MS : Math.max(0, Math.min(FLUSH_DELAY_MS, first + FLUSH_MAX_MS - now));
    const timer = setTimeout(() => { void this.flushHistory().catch(error => this.historyFailed(error)); }, delay);
    timer?.unref?.(); // A pending flush never keeps a Node process alive.
    this.flushPlan = { generation, signature, first, timer };
  }
  cancelFlush() { clearTimeout(this.flushPlan?.timer); this.flushPlan = null; }
  async flushHistory() {
    const plan = this.flushPlan; if (!plan) return;
    while (this.running || this.flushing) await (this.running || this.flushing).catch(() => {});
    if (this.flushPlan !== plan) return; // A later scan rescheduled it.
    this.cancelFlush();
    // A scope change cancels the flush: the next scan takes a new baseline.
    if (plan.generation !== this.scopeLoad) return;
    this.flushing = this.commitHistory().finally(() => { this.flushing = null; });
    return this.flushing;
  }
  // A history failure never stops the scan or a write: it becomes a status issue, and the changes stay pending.
  historyFailed(error) {
    if (this.disposed) return;
    this.plugin.logger?.warn?.("history.write-failed", { error: error?.message });
    this.plugin.setIssue?.("history", new Error(t("Orbit could not write the task history: {error}", { error: error?.message || String(error) })));
  }
  // The lines of one task's history (every task's when `id` is empty), newest first, at most `limit` (1–500):
  // [{ v: 1, at, id, event: "created" | "changed" | "removed", before?, after? }] (history-store.js).
  async history(id, limit = 50) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("History limit must be 1–500.");
    return this.historyStore.query(typeof id === "string" ? id : "", limit);
  }
  // ---- Writes ----
  // Checks the relations that a write adds, never the whole graph: a hand edit can already hold a cycle or name a task
  // that is gone, and such a task must stay editable. `values` are the task's values after the write, `previous` those
  // before it (null for a new task). The rules are task-graph.js's (refusal): a new parent or prerequisite must not close
  // a cycle over parents and prerequisites, a task never waits for its own parent or subtask, and every task named must
  // be in the index. Each edge is checked against the graph with the edges before it already added, so two edges of one
  // write cannot slip past each other.
  validateRelations(id, values, previous = null) {
    const before = previous || {}, ids = value => Array.isArray(value) ? value.filter(other => typeof other === "string" && other) : [];
    const parent = values.parentId && values.parentId !== (before.parentId || "") ? values.parentId : "";
    const blockers = ids(values.blockedBy).filter(other => !ids(before.blockedBy).includes(other));
    const related = ids(values.related).filter(other => !ids(before.related).includes(other));
    if (!parent && !blockers.length && !related.length) return;
    const draft = { ...(this.records.get(id) || {}), id, values: { ...values, parentId: parent ? "" : values.parentId || "",
      blockedBy: ids(values.blockedBy).filter(other => !blockers.includes(other)), related: ids(values.related).filter(other => !related.includes(other)) } };
    const records = [...[...this.records.values()].filter(record => record.id !== id), draft];
    const refuse = reason => { if (reason) throw new Error(reason); };
    if (parent) { refuse(refusal(records, "parent", parent, id)); draft.values.parentId = parent; }
    for (const other of blockers) { refuse(refusal(records, "blocks", other, id)); draft.values.blockedBy.push(other); }
    for (const other of related) refuse(refusal(records, "related", id, other));
  }
  // The subtasks named when a task was created (`children`: [{ id } | { title }]): an existing task is adopted, a title
  // becomes a new subtask. Each child stands alone: the result is the task with `children: [{ id?, title?, ok, error? }]`,
  // one entry per child in the given order.
  async attachChildren(record, children) {
    const results = [];
    for (const child of children) {
      const entry = child.id ? { id: child.id } : { title: child.title };
      try {
        this.assertWrite();
        if (child.id) {
          const current = this.get(child.id);
          if (!current) throw new Error(REASONS.missing);
          if (current.values.parentId !== record.id) await this.updateTask(child.id, { parentId: record.id }, { expectedHeads: current.heads });
        } else entry.id = (await this.createTask({ title: child.title, parentId: record.id })).id;
        results.push({ ...entry, ok: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        results.push({ ...entry, ok: false, error: error?.values && typeof error.values === "object" ? t(message, error.values) : message });
      }
    }
    return { ...(this.get(record.id) || record), children: results };
  }
  parentLink(id) {
    const parent = id ? this.records.get(id) : null;
    return parent ? { title: parent.values.title, path: parent.source.path, blockId: parent.source.blockId || "" } : undefined;
  }
  // The context of a task's readable meta line: its note, and its parent (looked up in the same note when unindexed).
  taskContext(path, values) { return { path, parent: values.parentId ? this.parentLink(values.parentId) : null }; }
  documentSnapshot(path, raw) { return { source: { path, documentHash: digest(raw), editorHash: digest(raw.replace(/\r\n/g, "\n").replace(/^﻿/, "")) } }; }
  async isTaskList(file) {
    try { return taskDocumentKind(splitFrontmatter(await this.app.vault.read(file), parseYaml).properties) === "list"; } catch { return false; }
  }
  // The task list a new task goes into: { path, file }, with `file` null while there is none (the write creates it at
  // place("tasks")).
  async taskListTarget() {
    const vault = this.app.vault;
    for (const path of [this.taskList, this.local.taskList]) {
      const file = path ? vault.getAbstractFileByPath(path) : null;
      if (file instanceof TFile && (path === this.taskList || await this.isTaskList(file))) { this.personalPaths.add(path); return { path, file }; }
    }
    const path = place("tasks"), file = vault.getAbstractFileByPath(path);
    if (!file) { this.personalPaths.add(path); return { path, file: null }; }
    if (file instanceof TFile && await this.isTaskList(file)) { this.personalPaths.add(path); return { path, file }; }
    throw new Error(t("{path} holds a note that is no task list. Move it, then try again.", { path }));
  }
  // The task list this device wrote to: the one it keeps using when several exist.
  async rememberTaskList(path) {
    if (!path || this.local.taskList === path) return;
    this.local.taskList = path; await this.saveLocal();
  }
  async loadLocal() {
    try {
      const adapter = this.app.vault.adapter, path = this.localFile(LOCAL_STATE);
      if (!await adapter.exists(path)) return;
      const stored = JSON.parse(await adapter.read(path));
      if (stored?.v === 1) this.local = { taskList: typeof stored.taskList === "string" && safePath(stored.taskList) ? stored.taskList : "", rolledAt: Number(stored.rolledAt) || 0 };
    } catch { /* This device starts without a remembered state. */ }
  }
  async saveLocal() {
    try {
      const adapter = this.app.vault.adapter, path = this.localFile(LOCAL_STATE), folder = parentOf(path);
      if (typeof adapter.mkdir === "function" && !await adapter.exists(folder)) await adapter.mkdir(folder);
      await adapter.write(path, `${JSON.stringify({ v: 1, taskList: this.local.taskList, rolledAt: this.local.rolledAt })}\n`);
    } catch (error) { this.plugin.logger?.warn?.("workspace.state-write-failed", { error: error?.name || "Error" }); }
  }
  // Creates a task in the task list (and the task list, when there is none). `values` holds task fields (PATCH_FIELDS)
  // and, optionally, `children`: subtasks to adopt or create once the task exists (attachChildren). `options.beforeWrite`
  // runs just before the note is written.
  createTask(values, id = newId(), options = {}) {
    let children;
    if (values && typeof values === "object" && !Array.isArray(values) && values.children !== undefined) {
      ({ children, ...values } = values);
      if (!Array.isArray(children) || children.length > 100 || children.some(child => !child || typeof child !== "object" || Array.isArray(child) || Object.keys(child).length !== 1
        || !(typeof child.id === "string" ? TASK_ID.test(child.id) && child.id !== id : typeof child.title === "string" && child.title.trim() && child.title.length <= 300 && !/[\r\n\0]/.test(child.title)))
        || new Set(children.filter(child => child.id).map(child => child.id)).size !== children.filter(child => child.id).length) return Promise.reject(new Error("Name up to 100 subtasks, each by the id of an existing task or by a one-line title."));
    }
    const created = this.createOne(values, id, options);
    return children ? created.then(record => this.attachChildren(record, children)) : created;
  }
  createOne(values, id, options) {
    return this.enqueue(async () => {
      this.assertWrite(); validateTaskPatch(values); values = clone(values);
      if (!values.title?.trim()) throw new Error("Task title is required.");
      if (!TASK_ID.test(id)) throw new Error("Invalid task ID.");
      if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before creating tasks.");
      if (this.get(id)) throw new Error("Task already exists; nothing was overwritten.");
      this.validateRelations(id, values);
      // A new task records when it was created; the default rank puts it first in manual order.
      const now = new Date().toISOString(), content = values.description || "";
      const data = taskData({ status: "todo", rank: -Date.now(), ...values, id, title: values.title.trim(), createdAt: now, updatedAt: now });
      const vault = this.app.vault, { path, file } = await this.taskListTarget();
      this.assertWrite();
      const check = () => {
        this.assertWrite();
        if (!this.allowedSource(path)) throw new Error("Source moved, was replaced, or left the watched scope. Refresh before writing.");
        if (this.get(id)) throw new Error("Task already exists; nothing was overwritten.");
        this.validateRelations(id, data); options.beforeWrite?.();
      };
      const prepare = current => {
        const next = appendTask(current, data, content, this.taskContext(path, data));
        if (Buffer.byteLength(next, "utf8") > this.scope.maxFileBytes) throw new Error("The task list exceeds 1 MiB; no text was written.");
        scanVaultMarkdown(path, next); // Checks the blocks before anything is written.
        return next;
      };
      if (file) {
        const raw = await vault.read(file), snapshot = this.documentSnapshot(path, raw);
        this.assertSourceEditor(snapshot, file);
        await vault.process(file, current => {
          this.assertSourceEditor(snapshot, file); check();
          if (digest(current) !== snapshot.source.documentHash) throw new Error("The task list changed; refresh before creating a task.");
          return prepare(current);
        });
      } else {
        check(); await this.ensureFolder(parentOf(path));
        if (vault.getAbstractFileByPath(path)) throw new Error("A task list appeared at the same time; try again.");
        await vault.create(path, prepare(taskListText()));
      }
      await this.rememberTaskList(path);
      this.wrote = true; await this.scan(); return this.get(id);
    });
  }
  assertSourceEditor(record, file = this.app.vault.getAbstractFileByPath(record.source.path)) {
    this.assertWrite();
    if (!(file instanceof TFile) || file.path !== record.source.path || this.app.vault.getAbstractFileByPath(record.source.path) !== file || !this.allowedSource(file.path)) throw new Error("Source moved, was replaced, or left the watched scope. Refresh before writing.");
    // A quarantined note shows its last good records, so nothing is written into it until it indexes again.
    const quarantined = this.quarantine.get(file.path);
    if (quarantined) throw new Error(t("Orbit cannot index {path}, so it is not edited from here until the note is repaired: {error}", { path: file.path, error: quarantined.message }));
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
      const view = leaf.view;
      if (view.file?.path === record.source.path && view.editor?.getValue) {
        const normalize = text => String(text).replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
        const text = normalize(view.editor.getValue());
        const cleanDisk = typeof view.data === "string" && view.dirty !== true && text === normalize(view.data);
        if (!cleanDisk && digest(text) !== (record.source.editorHash || record.source.documentHash)) throw new Error("The source editor has unsaved or newer text. Save it and refresh before a board/API edit.");
      }
    }
  }
  // Writes `patch` into the block of a task of a task document. A write that changes the task also records when it last
  // changed, and stores the current paths of linked documents that moved; a write that changes nothing leaves the note
  // byte for byte. Guarded per-task via block-level heads so sibling edits in the same note never cause false conflicts.
  async writeTask(record, patch, beforeWrite = () => {}) {
    this.assertWrite(); validateTaskPatch(patch); patch = clone(patch); this.assertSourceEditor(record);
    const file = this.app.vault.getAbstractFileByPath(record.source.path);
    await this.app.vault.process(file, raw => {
      this.assertSourceEditor(record, file); beforeWrite();
      const liveRecords = scanVaultMarkdown(file.path, raw);
      const live = liveRecords.find(item => item.id === record.id);
      if (!live?.source.personal) throw new Error("Task identity changed.");
      const expectedHead = Array.isArray(record.heads) && record.heads.length ? record.heads[0] : record.source.hash;
      if (!expectedHead || live.heads?.[0] !== expectedHead) throw new Error("Task changed after display; review before saving.");
      this.validateRelations(record.id, { ...live.values, ...patch }, live.values);
      const base = { ...(this.staleRelations(live.values, this.metaHints(live.source.text, file.path)) || {}), ...patch };
      const mergedValues = { ...live.values, ...base };
      const localParent = mergedValues.parentId ? liveRecords.find(item => item.id === mergedValues.parentId) : null;
      const context = localParent
        ? { path: file.path, parent: { title: localParent.values.title, path: file.path, blockId: localParent.source.blockId || "" } }
        : this.taskContext(file.path, mergedValues);
      let next = updatePersonalTask(raw, record.id, base, context);
      if (next !== raw) next = updatePersonalTask(raw, record.id, { ...base, updatedAt: new Date().toISOString() }, context);
      if (Buffer.byteLength(next, "utf8") > this.scope.maxFileBytes) throw new Error("The task list exceeds 1 MiB; no text was written.");
      scanVaultMarkdown(file.path, next); return next;
    });
  }
  // Changes a task: any field of PATCH_FIELDS for a task of a task document, the title and the status for a checkbox of
  // a note. `options`: expectedHeads (the heads shown, refused when the task changed since), beforeWrite.
  updateTask(id, patch, options = {}) {
    this.assertWrite(); validateTaskPatch(patch); patch = clone(patch);
    return this.enqueue(async () => {
      this.assertWrite();
      options.beforeWrite?.();
      const record = this.get(id); if (!record) throw new Error("Native task not found; refresh the watched folders.");
      if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before source edits.");
      this.assertSourceEditor(record);
      if (options.expectedHeads && JSON.stringify(options.expectedHeads) !== JSON.stringify(record.heads)) throw new Error("Task changed after display; review before saving.");
      if (record.source.personal) {
        this.validateRelations(id, { ...record.values, ...patch }, record.values);
        await this.writeTask(record, patch, options.beforeWrite);
        if (record.source.path === this.taskList) await this.rememberTaskList(record.source.path);
      } else {
        if (!options.nativeToggle && patch.status && (patch.status === "done") !== (record.values.status === "done")) {
          if (!["todo", "done"].includes(patch.status)) throw new Error("Reopen this inline task with its checkbox before selecting another workflow status.");
          const changed = Object.keys(patch).filter(key => JSON.stringify(patch[key]) !== JSON.stringify(record.values[key]));
          if (changed.length > 1) throw new Error("Save the other edits first, then complete this inline task separately so Tasks recurrence stays intact.");
          return this.toggleTaskCore(id, options.expectedHeads || record.heads, options);
        }
        if (patch.note !== undefined && patch.note !== record.source.path) throw new Error("Inline task source paths cannot be changed by a task patch.");
        const changed = Object.keys(patch).filter(key => JSON.stringify(patch[key]) !== JSON.stringify(record.values[key]));
        if (changed.some(key => !["title", "status", "note"].includes(key))) throw new Error("A checkbox in a note takes a title and a status. Use a task of the task list for other properties.");
        const file = this.app.vault.getAbstractFileByPath(record.source.path);
        await this.app.vault.process(file, raw => {
          this.assertSourceEditor(record, file); options.beforeWrite?.();
          if (digest(raw) !== record.source.documentHash) throw new Error("Source document changed. Refresh before editing.");
          return patchBlock(raw, record, patch);
        });
      }
      this.wrote = true; await this.scan(); return this.get(id);
    });
  }
  async toggleTask(id, expectedHeads, options = {}) {
    options.beforeWrite?.();
    const record = this.get(id); if (!record) throw new Error("Refresh the source task first.");
    if (!Array.isArray(expectedHeads) || JSON.stringify(record.heads) !== JSON.stringify(expectedHeads)) throw new Error("Query the task, then provide current expectedHeads before toggling.");
    const status = record.values.status === "done" ? "todo" : "done";
    if (record.source.personal) return this.updateTask(id, { status }, { ...options, expectedHeads });
    return this.enqueue(() => this.toggleTaskCore(id, expectedHeads, options));
  }
  async toggleTaskCore(id, expectedHeads, options = {}) {
    options.beforeWrite?.();
    const record = this.get(id); if (!record) throw new Error("Refresh the source task first.");
    if (!Array.isArray(expectedHeads) || JSON.stringify(record.heads) !== JSON.stringify(expectedHeads)) throw new Error("Query the task, then provide current expectedHeads before toggling.");
    const status = record.values.status === "done" ? "todo" : "done";
    if (record.source.personal) throw new Error("Personal tasks use updateTask directly.");
    this.assertWrite(); this.assertSourceEditor(record);
    if (this.diagnostics.length) throw new Error("Source changed or has diagnostics; refresh before toggling.");
    // Obsidian Tasks completes a recurring checkbox itself (it adds the next occurrence); without it Orbit only ticks.
    const tasks = this.app.plugins?.plugins?.["obsidian-tasks-plugin"]?.apiV1;
    if (typeof tasks?.executeToggleTaskDoneCommand !== "function") {
      if (primaryText(record).includes("🔁")) throw new Error("Enable Tasks 7.2+ or toggle this recurring task in its source; Orbit will not approximate recurrence.");
      const file = this.app.vault.getAbstractFileByPath(record.source.path);
      await this.app.vault.process(file, raw => {
        this.assertSourceEditor(record, file); options.beforeWrite?.();
        if (digest(raw) !== record.source.documentHash) throw new Error("Source document changed. Refresh before editing.");
        return patchBlock(raw, record, { status });
      });
      this.wrote = true; await this.scan(); return this.get(id);
    }
    const file = this.app.vault.getAbstractFileByPath(record.source.path);
    await this.app.vault.process(file, raw => {
      this.assertSourceEditor(record, file); options.beforeWrite?.();
      if (this.app.plugins?.plugins?.["obsidian-tasks-plugin"]?.apiV1 !== tasks) throw new Error("Tasks provider changed; retry after refreshing.");
      const lines = raw.split(/\r?\n/); const actual = lines.slice(record.source.line, record.source.endLine + 1).join("\n");
      if (digest(raw) !== record.source.documentHash || actual !== record.source.text) throw new Error("Source changed before Tasks API toggle.");
      const stable = patchBlock(raw, record, {}); const stableLines = stable.split(/\r?\n/);
      const result = tasks.executeToggleTaskDoneCommand(stableLines[record.source.line], file.path);
      if (typeof result !== "string" || !result.trim()) throw new Error("Tasks returned no editable Markdown.");
      const output = result.split(/\r?\n/);
      const rows = output.map((line, index) => /^\s*(?:[-*+]|\d+[.)])\s+\[[^\]]\]/.test(line) ? index : -1).filter(index => index >= 0);
      const completed = rows.filter(index => /^\s*(?:[-*+]|\d+[.)])\s+\[[xX]\]/.test(output[index]));
      const original = rows.length === 1 ? rows[0] : status === "done" && completed.length === 1 ? completed[0] : -1;
      if (original < 0) throw new Error("Tasks returned ambiguous recurring identities; review the task in its source.");
      if (rows.length > 1 && record.source.endLine !== record.source.line) throw new Error("Complete recurring tasks with continuation text in Tasks directly; Orbit will not guess which occurrence owns those lines.");
      const anchorOf = line => /\s+\^([\w-]+)\s*$/.exec(line)?.[1];
      const originalAnchor = anchorOf(stableLines[record.source.line]);
      for (const index of rows) {
        const id = index === original ? record.id : newId();
        const returnedAnchor = anchorOf(output[index]);
        const anchor = index === original ? originalAnchor || returnedAnchor
          : returnedAnchor && returnedAnchor !== originalAnchor ? returnedAnchor : `orbit-${id}`;
        const text = output[index].replace(/\s*<!--\s*orbit-(?:id:[0-9a-f-]{36}|status:[a-z-]+)\s*-->/g, "").replace(/\s+\^[\w-]+\s*$/, "").trimEnd();
        output[index] = `${text}${anchor === `orbit-${id}` ? "" : ` <!-- orbit-id:${id} -->`}${anchor ? ` ^${anchor}` : ""}`;
      }
      stableLines.splice(record.source.line, 1, ...output);
      return stableLines.join(raw.includes("\r\n") ? "\r\n" : "\n");
    });
    this.wrote = true; await this.scan(); return this.get(id);
  }
  // Links a document to a task of a task document (`link`), or unlinks it: `path` is a vault-relative Markdown path,
  // `expectedHeads` the task's heads as shown. Resolves with the task.
  async linkDocument(taskId, path, expectedHeads, link = true) {
    this.assertWrite();
    if (typeof taskId !== "string" || !taskId || !safePath(path)) throw new Error("Provide the task id and the path of a Markdown note.");
    if (!Array.isArray(expectedHeads)) throw new Error("Query the task, then provide expectedHeads for a guarded update.");
    const task = this.get(taskId);
    if (!task) throw new Error("Native task not found; refresh the watched folders.");
    if (!task.source.personal) throw new Error("Only tasks of the task list link documents.");
    const links = Array.isArray(task.values.links) ? task.values.links : [];
    if (link ? links.includes(path) : !links.includes(path)) return task;
    return this.updateTask(taskId, { links: link ? [...links, path] : links.filter(item => item !== path) }, { expectedHeads });
  }
  // Carries the tasks of Orbit Personal 0.0.1 over. `paths` name its task documents (`orbit_kind: personal-tasks`: the
  // task list and its quarter pages, in the same block format with more fields). Their tasks are appended to the task
  // list, which is created when there is none; a closed task of a quarter page goes to the quarter page of the same
  // quarter beside the task list. A task keeps the fields of a task block (FIELDS) and its description; the other fields
  // and regions of the old blocks stay behind. A task whose ID the index or its destination already holds is skipped,
  // so a second run appends nothing. Nothing is written unless every destination can take its tasks, and the old
  // documents are never changed. Resolves with { tasks: <number appended> }.
  importLegacy(paths) {
    return this.enqueue(async () => {
      if (!Array.isArray(paths) || paths.length > 1000 || paths.some(path => !safePath(path))) throw new Error("Name the task documents to carry over by their vault paths.");
      this.assertWrite();
      await this.scan(); this.assertWrite();
      if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before creating tasks.");
      const vault = this.app.vault, open = [], closed = new Map(), seen = new Set();
      for (const path of paths) {
        const file = vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) continue;
        const raw = await vault.read(file);
        if (splitFrontmatter(raw, parseYaml).properties.orbit_kind !== "personal-tasks") continue;
        const period = periodOfPath(path);
        for (const task of parsePersonalTasks(raw)?.tasks || []) {
          if (seen.has(task.data.id) || this.records.has(task.data.id)) continue;
          seen.add(task.data.id);
          const entry = { data: task.data, description: task.description };
          if (period && ["done", "canceled"].includes(task.data.status)) { if (!closed.has(period)) closed.set(period, []); closed.get(period).push(entry); }
          else open.push(entry);
        }
      }
      const target = await this.taskListTarget(), destinations = new Map([[target.path, open]]);
      for (const [period, entries] of closed) {
        const page = this.quarterPages.get(period) || quarterPagePath(target.path, period);
        destinations.set(page, [...(destinations.get(page) || []), ...entries]);
      }
      // Where each carried task goes, for the parent links of the meta lines.
      const placed = new Map();
      for (const [path, entries] of destinations) for (const entry of entries) placed.set(entry.data.id, { path, title: entry.data.title });
      const contextOf = (path, data) => {
        if (!data.parentId) return { path, parent: null };
        const carried = placed.get(data.parentId);
        return { path, parent: carried ? { title: carried.title, path: carried.path, blockId: `orbit-${data.parentId}` } : this.parentLink(data.parentId) || null };
      };
      // Every destination's new text first, so that nothing is written unless every destination can take its tasks.
      const writes = [];
      for (const [path, entries] of destinations) {
        if (!entries.length) continue;
        const file = vault.getAbstractFileByPath(path), raw = file instanceof TFile ? await vault.read(file) : null;
        if (file && (raw === null || !taskDocumentKind(splitFrontmatter(raw, parseYaml).properties))) throw new Error(t("{path} holds a note that is no task list. Move it, then try again.", { path }));
        if (file) { this.personalPaths.add(path); this.assertSourceEditor(this.documentSnapshot(path, raw), file); }
        let base = raw ?? (path === target.path ? taskListText() : quarterPageText(periodOfPath(path)));
        const eol = base.includes("\r\n") ? "\r\n" : "\n";
        if (!parsePersonalTasks(base)) base += `${base && !base.endsWith("\n") ? eol : ""}${eol}${emptyRegion(eol)}`;
        const there = new Set(parsePersonalTasks(base).tasks.map(task => task.data.id));
        const blocks = entries.filter(entry => !there.has(entry.data.id)).map(entry => ({ data: entry.data, text: taskBlock(entry.data, entry.description, eol, contextOf(path, entry.data)) }));
        if (!blocks.length) continue;
        const next = insertBlocks(base, blocks);
        if (Buffer.byteLength(next, "utf8") > this.scope.maxFileBytes) throw new Error(t("{path} would exceed 1 MiB with the carried tasks; nothing was written.", { path }));
        scanVaultMarkdown(path, next); // Checks the blocks before anything is written.
        writes.push({ path, file, raw, next, ids: blocks.map(block => block.data.id) });
      }
      let appended = 0;
      for (const write of writes) {
        if (write.file) {
          await vault.process(write.file, current => {
            if (digest(current) !== digest(write.raw)) throw new Error(t("{path} changed while Orbit carried the tasks over; run it again.", { path: write.path }));
            return write.next;
          });
        } else {
          await this.ensureFolder(parentOf(write.path));
          if (vault.getAbstractFileByPath(write.path)) throw new Error(t("{path} changed while Orbit carried the tasks over; run it again.", { path: write.path }));
          await vault.create(write.path, write.next);
        }
        this.personalPaths.add(write.path);
        // The carried tasks enter this device's history baseline without a line: they were not created now.
        for (const id of write.ids) this.quiet.add(id);
        appended += write.ids.length;
      }
      if (appended) { await this.rememberTaskList(target.path); await this.scan(); }
      return { tasks: appended };
    });
  }
  // ---- Repairs and rollover ----
  // Repairs, silently, what the task documents store about other documents and tasks: `links` that point where a
  // document no longer is move to its current path, and a meta line that names a renamed parent shows the new title. It
  // runs after a rename, after the first scan and when a parent's title changes. One write per task document and run; a
  // document that changed or is open with unsaved text waits for the next run.
  scheduleRepair() {
    if (this.disposed || !this.started) return;
    clearTimeout(this.repairTimer);
    this.repairTimer = setTimeout(() => { this.repairTimer = null; void this.repairRelations().catch(() => {}); }, REPAIR_DELAY_MS);
    this.repairTimer?.unref?.();
  }
  // Whether one task needs the repair: its stored links moved, or its parent was renamed.
  needsRepair(data, text, path, title) { return Boolean(this.staleRelations(data, this.metaHints(text, path))) || staleParentLabel(text, title); }
  async repairRelations() {
    if (this.disposed || !this.started) return;
    await this.scan();
    return this.enqueue(async () => {
      try { this.assertWrite(); } catch { return; }
      if (this.diagnostics.length) return;
      const files = new Map(), title = id => this.records.get(id)?.values.title;
      for (const record of this.records.values()) {
        if (!record.source?.personal || !this.needsRepair(record.values, record.source.text, record.source.path, title(record.values.parentId))) continue;
        if (!files.has(record.source.path)) files.set(record.source.path, []);
        files.get(record.source.path).push(record.id);
      }
      let wrote = false;
      for (const [path, ids] of files) {
        const record = this.records.get(ids[0]);
        try {
          const file = this.app.vault.getAbstractFileByPath(path);
          this.assertSourceEditor(record, file);
          await this.app.vault.process(file, raw => {
            this.assertSourceEditor(record, file);
            if (digest(raw) !== record.source.documentHash) throw new Error("The task document changed; the next run repairs it.");
            let next = raw;
            for (const id of ids) {
              const task = parsePersonalTasks(next)?.tasks.find(item => item.data.id === id);
              if (!task || !this.needsRepair(task.data, task.text, path, title(task.data.parentId))) continue;
              const patch = this.staleRelations(task.data, this.metaHints(task.text, path)) || {};
              next = updatePersonalTask(next, id, patch, this.taskContext(path, { ...task.data, ...patch }));
            }
            if (Buffer.byteLength(next, "utf8") > this.scope.maxFileBytes) throw new Error("The task list exceeds 1 MiB; no text was written.");
            scanVaultMarkdown(path, next);
            wrote ||= next !== raw;
            return next;
          });
        } catch { /* Board shows the current paths meanwhile; the task's next write stores them. */ }
      }
      if (wrote) await this.scan();
    }).then(() => this.tidyTaskFiles());
  }
  // The task list only grows, and at 1 MiB it could no longer be indexed. This device therefore moves closed work into
  // quarter pages ("已完成任务 <YYYY> Q<n>.md", `orbit_period: <YYYY>-Q<n>`) beside it: whole task documents, so the moved
  // tasks keep their IDs, and a task that is reopened there comes back.
  //
  // What moves (rollPlan): whole subtrees of the task list that are done or canceled and whose newest change is older than
  // ROLL_AGE_MS, that no task outside them names as parent or prerequisite, and that no other note or canvas links by
  // block ID. A subtree goes to the page of the quarter of its newest change. It runs in the repair slot, at most once per
  // ROLL_EVERY_MS on this device, and only when the task list is larger than ROLL_BYTES or holds closed tasks older than
  // ROLL_STALE_MS. Open tasks found in quarter pages return in every slot. The destination's task IDs are read just
  // before the append, the source is written with a digest check, and a failure there takes the append back.
  async tidyTaskFiles({ now = Date.now() } = {}) {
    if (this.tidying) return this.tidying;
    this.tidying = (async () => {
      // After a pass that could not finish, the next slots wait ROLL_RETRY_MS.
      if (this.disposed || !this.started || this.diagnostics.length || Date.now() < (this.tidyAfter || 0)) return null;
      const span = this.plugin.logger?.span?.("tasks.rollover");
      const result = { returned: 0, rolled: 0, pages: [], failed: 0, skipped: "" };
      try {
        const live = this.taskList && !this.quarantine.has(this.taskList) ? this.taskList : "";
        if (!live) { result.skipped = "no-task-list"; return result; }
        const back = this.returnPlan(live);
        const due = !back.size ? await this.rollDue(live, now) : false;
        if (!back.size && !due) { result.skipped = "nothing-due"; return result; }
        // A pass with nothing to move is spent without writing.
        if (!back.size && !(await this.rollPlan(live, now)).size) { await this.markRolled(now); result.skipped = "nothing-eligible"; return result; }
        await this.enqueue(async () => {
          this.assertWrite();
          if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before moving tasks.");
          // Each move starts from a fresh index and stands alone: a page that cannot be written keeps its tasks where
          // they are and stops no other page.
          const move = async (from, to, ids, period = "") => {
            try { await this.moveTaskBlocks(from, to, ids, period); await this.scan(); return true; }
            catch (error) { result.failed++; this.plugin.logger?.warn?.("tasks.rollover-failed", { path: to, error: error?.name || "Error" }); await this.scan(); return false; }
          };
          for (const [page, ids] of this.returnPlan(live)) if (await move(page, live, ids)) result.returned += ids.length;
          if (!await this.rollDue(live, now)) return;
          const plan = await this.rollPlan(live, now);
          await this.markRolled(now);
          for (const [page, { ids, period }] of plan) if (await move(live, page, ids, period)) { result.rolled += ids.length; result.pages.push(page); }
        });
        if (result.failed) this.tidyAfter = Date.now() + ROLL_RETRY_MS;
        return result;
      } catch (error) {
        result.skipped = "failed"; this.tidyAfter = Date.now() + ROLL_RETRY_MS;
        this.plugin.logger?.warn?.("tasks.rollover-failed", { error: error?.name || "Error" });
        return result;
      } finally { span?.end({ returned: result.returned, rolled: result.rolled, pages: result.pages.length, failed: result.failed, skipped: result.skipped }); }
    })().finally(() => { this.tidying = null; });
    return this.tidying;
  }
  // Open tasks in the quarter pages plus their closed ancestor, descendant and related peers: Map of page → task IDs (parents before their subtasks).
  returnPlan(live) {
    const all = [...this.records.values()].filter(record => record.source?.personal);
    const byId = new Map(all.map(record => [record.id, record]));
    const children = new Map(), related = new Map();
    const relate = (a, b) => {
      if (!a || !b || a === b) return;
      if (!related.has(a)) related.set(a, new Set());
      related.get(a).add(b);
    };
    for (const record of all) {
      const parent = record.values?.parentId;
      if (parent && byId.has(parent)) {
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent).push(record.id);
      }
      for (const id of [...(Array.isArray(record.values?.related) ? record.values.related : []), ...(Array.isArray(record.relatedIds) ? record.relatedIds : [])]) {
        if (byId.has(id)) { relate(record.id, id); relate(id, record.id); }
      }
    }
    const eligible = record => {
      const path = record?.source?.path;
      return Boolean(record?.source?.personal && path && path !== live && !this.quarantine.has(path));
    };
    const selected = new Set(), queue = [];
    for (const record of all) {
      if (eligible(record) && !["done", "canceled"].includes(record.values.status)) {
        selected.add(record.id); queue.push(record.id);
      }
    }
    while (queue.length) {
      const id = queue.shift(), record = byId.get(id);
      if (!record) continue;
      const neighbors = [];
      if (record.values?.parentId) neighbors.push(record.values.parentId);
      for (const childId of children.get(id) || []) neighbors.push(childId);
      for (const peerId of related.get(id) || []) neighbors.push(peerId);
      for (const nextId of neighbors) {
        if (selected.has(nextId)) continue;
        if (!eligible(byId.get(nextId))) continue;
        selected.add(nextId); queue.push(nextId);
      }
    }
    const plan = new Map();
    if (!selected.size) return plan;
    const byPage = new Map();
    for (const id of selected) {
      const path = byId.get(id).source.path;
      if (!byPage.has(path)) byPage.set(path, new Set());
      byPage.get(path).add(id);
    }
    for (const [path, pageIds] of byPage) {
      const ordered = [];
      const visit = id => {
        if (!pageIds.has(id) || ordered.includes(id)) return;
        const parent = byId.get(id)?.values?.parentId;
        if (parent && pageIds.has(parent)) visit(parent);
        ordered.push(id);
      };
      for (const record of all) if (record.source.path === path && pageIds.has(record.id)) visit(record.id);
      if (ordered.length) plan.set(path, ordered);
    }
    return plan;
  }
  // When each task of `records` last changed (ms; 0 when nothing says): its own stamps, a rank that is a timestamp, and
  // the newest history line that names it.
  async changeTimes(records) {
    let touched = new Map();
    try { touched = await this.historyStore.touched(records.map(record => record.id)); } catch { touched = new Map(); }
    const time = value => { const at = Date.parse(value || ""); return Number.isFinite(at) ? at : 0; };
    return new Map(records.map(record => {
      const rank = Number(record.values.rank), ranked = Number.isFinite(rank) && Math.abs(rank) >= 1e11 ? Math.abs(rank) : 0;
      return [record.id, Math.max(time(record.values.updatedAt), time(record.values.createdAt), ranked, time(touched.get(record.id)))];
    }));
  }
  // Whether a rollover pass is due: not within ROLL_EVERY_MS of this device's last one, and the task list is large or
  // holds closed tasks that are long stale.
  async rollDue(live, now) {
    if (now - (this.local.rolledAt || 0) < ROLL_EVERY_MS) return false;
    if ((this.app.vault.getAbstractFileByPath(live)?.stat?.size || 0) > ROLL_BYTES) return true;
    const closed = [...this.records.values()].filter(record => record.source.path === live && record.source.personal && ["done", "canceled"].includes(record.values.status));
    if (!closed.length) return false;
    const times = await this.changeTimes(closed);
    return closed.some(record => times.get(record.id) > 0 && times.get(record.id) < now - ROLL_STALE_MS);
  }
  async markRolled(now) { this.local.rolledAt = now; await this.saveLocal(); }
  // The block IDs (orbit-<id>) of `path` that other notes link or embed, and that Orbit's own canvas exports show as file
  // cards, or null when Obsidian's link index or a canvas cannot say.
  async linkedBlocks(path) {
    const cache = this.app.metadataCache, resolved = cache?.resolvedLinks, adapter = this.app.vault.adapter;
    if (!resolved || typeof resolved !== "object") return null;
    const linked = new Set();
    try {
      const folder = place("canvases");
      for (const file of await adapter.exists(folder) ? (await adapter.list(folder)).files.filter(name => /\.canvas$/i.test(name)) : []) {
        const nodes = JSON.parse(await adapter.read(file))?.nodes;
        for (const node of Array.isArray(nodes) ? nodes : []) {
          const block = /^#\^(orbit-[0-9a-f-]{36})$/.exec(String(node?.subpath || ""));
          if (node?.type === "file" && node.file === path && block) linked.add(block[1]);
        }
      }
    } catch { return null; }
    for (const [source, targets] of Object.entries(resolved)) {
      if (source === path || !/\.md$/i.test(source) || !targets || !Object.prototype.hasOwnProperty.call(targets, path)) continue;
      let refs = null;
      try { refs = typeof cache.getCache === "function" ? cache.getCache(source) : cache.getFileCache?.(this.app.vault.getAbstractFileByPath(source)); } catch { refs = null; }
      if (!refs) return null; // Not indexed yet: nothing is moved on a guess.
      for (const ref of [...(refs.links || []), ...(refs.embeds || []), ...(refs.frontmatterLinks || [])]) {
        const block = /#\^(orbit-[0-9a-f-]{36})\s*$/.exec(String(ref?.link || ""));
        if (block) linked.add(block[1]);
      }
    }
    return linked;
  }
  // The closed subtrees of `live` that may move now: Map of quarter page → { ids (parents before their subtasks), period }.
  async rollPlan(live, now) {
    const plan = new Map(), linked = await this.linkedBlocks(live);
    if (!linked) return plan;
    const all = [...this.records.values()], own = all.filter(record => record.source.path === live && record.source.personal);
    const times = await this.changeTimes(own), children = new Map(), related = new Map(), byId = new Map(all.map(record => [record.id, record]));
    const relate = (a, b) => { if (!a || !b || a === b) return; if (!related.has(a)) related.set(a, new Set()); related.get(a).add(b); };
    for (const record of all) {
      const parent = record.values?.parentId;
      if (parent) { if (!children.has(parent)) children.set(parent, []); children.get(parent).push(record); }
      for (const id of [...(Array.isArray(record.values?.related) ? record.values.related : []), ...(Array.isArray(record.relatedIds) ? record.relatedIds : [])]) {
        if (byId.has(id)) { relate(record.id, id); relate(id, record.id); }
      }
    }
    const settled = record => record.source.path === live && record.source.personal === true && ["done", "canceled"].includes(record.values.status)
      && times.get(record.id) > 0 && times.get(record.id) < now - ROLL_AGE_MS && !linked.has(record.source.blockId);
    // A task moves only with its whole subtree: every subtask, however deep, is settled and in the same note.
    const whole = new Map(), visiting = new Set();
    const movable = record => {
      if (whole.has(record.id)) return whole.get(record.id);
      if (visiting.has(record.id)) return false;
      visiting.add(record.id);
      const result = settled(record) && (children.get(record.id) || []).every(movable);
      visiting.delete(record.id); whole.set(record.id, result);
      return result;
    };
    const moving = new Set(own.filter(movable).map(record => record.id));
    // Nothing that stays may wait for a task that leaves, and no `related` edge in `live` may be split across notes.
    const unmarkWithAncestors = startId => {
      let changed = false;
      const queue = [startId];
      while (queue.length) {
        const cur = queue.shift();
        for (let up = byId.get(cur); up && moving.has(up.id); up = byId.get(up.values.parentId)) {
          moving.delete(up.id); changed = true;
          for (const peerId of related.get(up.id) || []) if (moving.has(peerId)) queue.push(peerId);
        }
      }
      return changed;
    };
    for (let again = true; again;) {
      again = false;
      for (const record of all) {
        if (moving.has(record.id)) continue;
        for (const id of Array.isArray(record.values?.blockedBy) ? record.values.blockedBy : []) {
          if (unmarkWithAncestors(id)) again = true;
        }
        if (record.source?.path === live && record.source?.personal) {
          for (const peerId of related.get(record.id) || []) if (moving.has(peerId) && unmarkWithAncestors(peerId)) again = true;
        }
      }
    }
    // Group moving subtrees and `related` peers into connected components so every linked cluster moves in one batch to one quarter page.
    const visited = new Set();
    for (const seed of own) {
      if (!moving.has(seed.id) || visited.has(seed.id)) continue;
      const component = new Set([seed.id]), stack = [seed.id];
      visited.add(seed.id);
      while (stack.length) {
        const id = stack.pop(), record = byId.get(id);
        const neighbors = [];
        if (record?.values?.parentId && moving.has(record.values.parentId)) neighbors.push(record.values.parentId);
        for (const child of children.get(id) || []) if (moving.has(child.id)) neighbors.push(child.id);
        for (const peerId of related.get(id) || []) if (moving.has(peerId)) neighbors.push(peerId);
        for (const nextId of neighbors) {
          if (visited.has(nextId)) continue;
          visited.add(nextId); component.add(nextId); stack.push(nextId);
        }
      }
      const ids = []; let newest = 0;
      for (const root of own.filter(record => component.has(record.id) && !component.has(record.values.parentId))) {
        const walk = [root];
        while (walk.length) {
          const record = walk.pop();
          ids.push(record.id);
          newest = Math.max(newest, times.get(record.id));
          walk.push(...(children.get(record.id) || []).filter(child => component.has(child.id)).reverse());
        }
      }
      const period = quarterOf(newest), page = this.quarterPages.get(period) || quarterPagePath(live, period);
      if (!plan.has(page)) plan.set(page, { ids: [], period });
      plan.get(page).ids.push(...ids);
    }
    return plan;
  }
  // Moves the blocks of `ids` from one task document to another; a quarter page that does not exist yet is created for
  // `period`. Runs inside enqueue, on a fresh index.
  async moveTaskBlocks(from, to, ids, period = "") {
    this.assertWrite();
    if (!ids.length) return;
    const vault = this.app.vault, fromFile = vault.getAbstractFileByPath(from), toFile = vault.getAbstractFileByPath(to);
    const first = this.records.get(ids[0]);
    if (!first || ids.some(id => this.records.get(id)?.source.path !== from)) throw new Error("A task to move is no longer in its note.");
    this.assertSourceEditor(first, fromFile);
    if (toFile && !(toFile instanceof TFile)) throw new Error(t("{path} holds a note that is no task list. Move it, then try again.", { path: to }));
    if (!toFile && !period) throw new Error("A task to move is no longer in its note.");
    if (!safePath(to) || !this.physical(to)) throw new Error("Source moved, was replaced, or left the watched scope. Refresh before writing.");
    const rawFrom = await vault.read(fromFile), rawTo = toFile ? await vault.read(toFile) : null;
    if (toFile && !taskDocumentKind(splitFrontmatter(rawTo, parseYaml).properties)) throw new Error(t("{path} holds a note that is no task list. Move it, then try again.", { path: to }));
    if (digest(rawFrom) !== this.files.get(from) || (toFile && digest(rawTo) !== this.files.get(to))) throw new Error("The task document changed; the next run moves the tasks.");
    if (toFile) this.assertSourceEditor(this.documentSnapshot(to, rawTo), toFile);
    const base = rawTo ?? quarterPageText(period, rawFrom.includes("\r\n") ? "\r\n" : "\n");
    // The destination's IDs, read now: a block that is already there (another device moved it) is not written again,
    // and leaves the source only when the two copies hold the same task.
    const there = new Map((parsePersonalTasks(base)?.tasks || []).map(task => [task.data.id, task.data]));
    const taken = removeBlocks(rawFrom, ids);
    for (const block of taken.blocks) if (there.has(block.data.id) && stable(there.get(block.data.id)) !== stable(block.data)) throw new Error("A task is in two task documents with different data; both are kept for review.");
    const fresh = taken.blocks.filter(block => !there.has(block.data.id)), moved = new Set(ids);
    // Meta lines name a parent by a link: a parent that moved along is in the same note again, any other is where the
    // index has it; subtasks that stay behind link their parent in its new note.
    const title = id => this.records.get(id)?.values.title;
    const context = (path, data, inside) => ({ path, parent: !data.parentId ? null : inside(data.parentId) ? { title: title(data.parentId), path, blockId: `orbit-${data.parentId}` }
      : moved.has(data.parentId) ? { title: title(data.parentId), path: to, blockId: `orbit-${data.parentId}` } : this.parentLink(data.parentId) || null });
    let nextTo = insertBlocks(base, fresh);
    for (const block of fresh) nextTo = updatePersonalTask(nextTo, block.data.id, {}, context(to, block.data, id => moved.has(id) || there.has(id)));
    let nextFrom = taken.raw;
    for (const task of parsePersonalTasks(nextFrom)?.tasks || []) if (moved.has(task.data.parentId)) nextFrom = updatePersonalTask(nextFrom, task.data.id, {}, context(from, task.data, () => false));
    for (const [path, text] of [[to, nextTo], [from, nextFrom]]) {
      if (Buffer.byteLength(text, "utf8") > this.scope.maxFileBytes) throw new Error("The task list exceeds 1 MiB; no text was written.");
      scanVaultMarkdown(path, text); // Checks the blocks before anything is written.
    }
    this.assertWrite();
    let created = null;
    if (toFile) await vault.process(toFile, current => { this.assertWrite(); if (digest(current) !== digest(rawTo)) throw new Error("The task document changed; the next run moves the tasks."); return nextTo; });
    else { await this.ensureFolder(parentOf(to)); if (vault.getAbstractFileByPath(to)) throw new Error("The task document changed; the next run moves the tasks."); created = await vault.create(to, nextTo); }
    this.personalPaths.add(to);
    try {
      await vault.process(fromFile, current => {
        this.assertSourceEditor(first, fromFile);
        if (digest(current) !== digest(rawFrom)) throw new Error("The task document changed; the next run moves the tasks.");
        return nextFrom;
      });
    } catch (error) {
      // The source still holds every block, so the append goes back: no task may stand in two notes.
      try {
        const file = created || toFile;
        if (digest(await vault.read(file)) === digest(nextTo)) { if (created) { if (typeof vault.delete === "function") await vault.delete(file); else await vault.adapter.remove(to); } else await vault.process(file, current => digest(current) === digest(nextTo) ? rawTo : current); }
      } catch (undo) { this.plugin.logger?.warn?.("tasks.rollover-undo-failed", { path: to, error: undo?.name || "Error" }); }
      throw error;
    }
  }
  // ---- Whiteboard positions (board-layout.js) ----
  // Each device keeps the positions of the cards it moved in its own state file (whiteboard--<device>.jsonl) and
  // rewrites only that file; the layout shown is the fold of all files (per task the newest move).
  // The fold of every device's file: { nodes: [{ id, x, y, at }] }, sorted by task ID.
  async boardLayout() {
    const nodes = await this.foldBoardFiles();
    this.boardKey = stable(nodes);
    return { nodes };
  }
  async foldBoardFiles() {
    const adapter = this.app.vault.adapter, folder = place("state"), lists = [];
    if (!await adapter.exists(folder)) return [];
    for (const file of (await adapter.list(folder)).files) {
      const info = stateFileOf(file);
      if (info?.name !== STATE_NAME || info.extension !== STATE_EXTENSION || (this.app.vault.getAbstractFileByPath?.(file)?.stat?.size || 0) > BOARD_FILE_BYTES) continue;
      assertPhysicalPath(adapter.getBasePath?.(), file);
      try { lists.push(parseLayout(await adapter.read(file))); } catch { /* A file that went away mid-sync counts next time. */ }
    }
    return foldLayout(lists);
  }
  // Merges the cards this device moved (`nodes`: [{ id, x, y, at }]) into its own file: per task the newer move stays,
  // entries of tasks that no longer exist leave (only while a complete index can say so), and the file is written only
  // when its text changes. Resolves with { path, changed }.
  setBoardLayout({ nodes } = {}) {
    const run = (this.boardQueue || Promise.resolve()).then(async () => {
      this.assertWrite();
      if (!Array.isArray(nodes) || nodes.length > MAX_NODES || nodes.some(item => !layoutNode(item))) throw new Error("Provide nodes as a list of { id, x, y, at }: a task id, two finite numbers and an ISO time.");
      const device = this.deviceId();
      if (!device) throw new Error(t("This device has no Orbit device ID, so the whiteboard layout cannot be saved here."));
      const adapter = this.app.vault.adapter, path = stateFile(STATE_NAME, device, STATE_EXTENSION);
      assertPhysicalPath(adapter.getBasePath?.(), path);
      const before = await adapter.exists(path) ? await adapter.read(path) : "";
      const blindTaskDoc = [...this.quarantine.keys()].some(qPath => (this.personalPaths.has(qPath) || qPath === this.local?.taskList) && !this.documents.has(qPath));
      const complete = Boolean(this.stateKey) && !this.diagnostics.length && !blindTaskDoc;
      const exists = id => !complete || this.records.has(id);
      const text = serializeLayout(mergeLayout(parseLayout(before), nodes, exists));
      this.assertWrite();
      if (text !== before) { await this.ensureFolder(parentOf(path)); await adapter.write(path, text); }
      await this.boardLayoutChanged();
      return { path, changed: text !== before };
    });
    this.boardQueue = run.catch(() => {});
    return run;
  }
  // Tells the views when the fold changed: after this device's own write, and after a vault event of a whiteboard file
  // (another device's file arrived with a sync).
  async boardLayoutChanged() {
    if (this.disposed) return;
    const key = stable(await this.foldBoardFiles());
    if (key === this.boardKey) return;
    this.boardKey = key; this.app.workspace.trigger("orbit-board-layout:changed");
  }
  boardFileChanged(path) {
    if (this.disposed || stateFileOf(path)?.name !== STATE_NAME) return;
    clearTimeout(this.boardTimer);
    this.boardTimer = setTimeout(() => { this.boardTimer = null; void this.boardLayoutChanged().catch(() => {}); }, BOARD_EVENT_MS);
    this.boardTimer?.unref?.();
  }
  async openSource(id) {
    const record = this.get(id); if (!record) throw new Error("Source is unavailable.");
    const file = this.app.vault.getAbstractFileByPath(record.source.path);
    if (!(file instanceof TFile) || !this.allowedSource(file.path)) throw new Error("Source is outside the watched scope.");
    await this.app.workspace.getLeaf(false).openFile(file, { eState: { line: record.source.line } });
  }
  // A snapshot of tasks as a new canvas in place("canvases") (canvas.js): `ids` are 1–200 indexed tasks. Resolves with
  // { path, count, snapshot: true }.
  async exportCanvas(ids, { title = "Orbit tasks" } = {}) {
    this.assertWrite();
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_CANVAS_ITEMS || new Set(ids).size !== ids.length || ids.some(id => typeof id !== "string")) throw new Error("Provide 1–200 unique task IDs for Canvas export.");
    await this.scan(); this.assertWrite();
    if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before Canvas export.");
    const records = ids.map(id => this.get(id));
    const check = () => {
      this.assertWrite();
      for (const record of records) { if (!record) throw new Error("An exported task disappeared; refresh and export again."); this.assertSourceEditor(record); }
    };
    check(); const data = canvasData(records, { title });
    const folder = place("canvases"), path = `${folder}/${newId()}.canvas`;
    assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), path);
    await this.ensureFolder(folder); check();
    const file = await this.app.vault.create(path, `${JSON.stringify(data, null, 2)}\n`);
    return { path: file.path, count: records.length, snapshot: true };
  }
  // Rebuilds this device's caches (maintenance): every note is parsed again, every path checked again, every history
  // file read again, then the vault is scanned.
  async rebuildCaches() {
    this.parsed = null; this.stateKey = ""; this.itemsKey = ""; this.relationMemo = new WeakMap(); this.projections = new WeakMap();
    forgetPhysicalPaths(); this.historyStore.reset();
    await this.scan();
  }
  dispose() {
    this.disposed = true; clearTimeout(this.timer); clearTimeout(this.repairTimer); clearTimeout(this.boardTimer);
    // The pending history is written on the way out; unload does not wait for it.
    void (async () => { if (this.flushPlan) { await this.flushHistory(); } })().catch(() => {}).finally(() => this.historyStore.dispose?.());
  }
}
module.exports = { WorkspaceService };
