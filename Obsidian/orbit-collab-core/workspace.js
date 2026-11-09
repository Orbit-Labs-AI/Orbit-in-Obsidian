"use strict";
const { parseYaml, stringifyYaml, TFile } = require("obsidian");
const { newId, validLogin, safeNotePath, STATUSES, PRIORITIES, LEGACY_ROOT, eventPath } = require("./core");
const { place, storeRoot, currentLayout, recordAt } = require("./store-layout");
const { storeReadme, packsReadme, tasksBase, readmeFolders } = require("./store-pages");
const { DEFAULT_SCOPE, digest, stableId, safePath, archivedPath, hiddenPath, assertPhysicalPath, within, inScope, validateScope, loginList, ownerLogin, splitFrontmatter, scanMarkdown, patchBlock, linkChildren } = require("./markdown");
const { canvasData, MAX_CANVAS_ITEMS } = require("./canvas");
const { assertCanEdit, canEdit } = require("./permissions");
const { appendTask, updatePersonalTask, parsePersonalTasks, staleParentLabel, syncComments, emptyRegion, MANAGED_NOTICE } = require("./personal-tasks");
const { t } = require("./i18n");
const { canonicalAuthors, documentAuthors, documentOwner } = require("./document-metadata");
const { HistoryStore, observedItem, involved, stable, changedPair, sameChange } = require("./history-store");
const { ordered, ORDER } = require("./properties");
// A key's place in the canonical property order (properties.js); keys it does not list come after the listed ones.
const propertyRank = key => { const index = ORDER.indexOf(key); return index === -1 ? ORDER.length : index; };
const clone = value => JSON.parse(JSON.stringify(value));
// History flushes run 60 s after the latest scan that changed what is pending, at most 10 minutes after the first such
// scan; packing runs once per session, a few minutes after start.
const FLUSH_DELAY_MS = 60000, FLUSH_MAX_MS = 600000, PACK_DELAY_MS = 180000;
// Stored relation paths are repaired this long after a rename on this device, once Obsidian has rewritten the links in
// other notes (member task files included), or after a task's title changed (its subtasks' meta lines name it).
const REPAIR_DELAY_MS = 2500;
const OBSERVED = "Observed source state, not proof that the observing member authored external changes.";
const primaryText = record => record.source.text.split("\n")[(record.source.primaryLine ?? record.source.line) - record.source.line] || "";
const MAP = { note: "orbit_related_note", title: "orbit_title", description: "orbit_description", status: "orbit_status", priority: "orbit_priority", labels: "orbit_labels", project: "orbit_project", cycle: "orbit_cycle", due: "orbit_due", decisionId: "orbit_decision", blockedBy: "orbit_blocked_by", rank: "orbit_rank", archived: "orbit_archived", parentId: "orbit_parent_id", permission: "orbit_permission", editors: "orbit_editors" };
// The task Bases file; its filter names the active layout's task folder (store-pages.js has the store's own pages).
const BASE = () => tasksBase(currentLayout());
function localDate() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
// Fields a conversion (promote) may set; source tracking and the stable task ID stay with the workspace.
const PROMOTE_FIELDS = ["title", "description", "assignees", "priority", "due", "labels", "project", "cycle", "status"];
// Markers Orbit adds to a pinned source block; a converted task's copy of the block leaves them out.
const stripMarkers = text => String(text).replace(/[ \t]*<!--\s*orbit-[\s\S]*?-->/g, "").replace(/[ \t]+\^orbit-[\w-]+(?=\s|$)/g, "");
// When a task was created, for newest-first lists: [0, time] from `createdAt` or a timestamp rank, [1, rank] otherwise.
function createdKey(record) {
  const at = Date.parse(record?.values?.createdAt || ""), rank = Number(record?.values?.rank);
  if (Number.isFinite(at)) return [0, at];
  if (Number.isFinite(rank) && Math.abs(rank) >= 1e11) return [0, Math.abs(rank)];
  return [1, Number.isFinite(rank) ? rank : 0];
}
function validateTaskPatch(patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch) || Object.keys(patch).some(k => ![...Object.keys(MAP), "assignee", "assignees", "note", "links", "mentions"].includes(k))) throw new Error("Unsupported native task field.");
  // Linked mentions (member task notes only): up to 100 distinct candidate IDs, in the member's order.
  if (patch.mentions !== undefined && (!Array.isArray(patch.mentions) || patch.mentions.length > 100 || patch.mentions.some(id => typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) || new Set(patch.mentions).size !== patch.mentions.length)) throw new Error("Link up to 100 distinct mentions.");
  // Linked documents (member task notes only): up to 20 distinct vault-relative Markdown paths.
  if (patch.links !== undefined && (!Array.isArray(patch.links) || patch.links.length > 20 || patch.links.some(path => !safeNotePath(path)) || new Set(patch.links).size !== patch.links.length)) throw new Error("Link up to 20 distinct Markdown notes outside private and archive folders.");
  for (const key of ["title", "description", "project", "cycle", "due", "decisionId", "note"]) if (patch[key] !== undefined && (typeof patch[key] !== "string" || patch[key].length > (key === "description" ? 10000 : 1024) || patch[key].includes("\0"))) throw new Error(`Invalid ${key}.`);
  if (patch.title !== undefined && (!patch.title.trim() || patch.title.length > 300 || /[\r\n]/.test(patch.title))) throw new Error("Enter a title of 1–300 characters on one line.");
  if (patch.status !== undefined && !STATUSES.includes(patch.status)) throw new Error("Unknown status.");
  if (patch.priority !== undefined && !PRIORITIES.includes(patch.priority)) throw new Error("Unknown priority.");
  if (patch.permission !== undefined && !["team", "participants", "owner"].includes(patch.permission)) throw new Error("Unknown permission.");
  if (patch.editors !== undefined && (!Array.isArray(patch.editors) || patch.editors.length > 100 || patch.editors.some(login => !validLogin(login)))) throw new Error("Invalid editors.");
  if (patch.parentId !== undefined && patch.parentId !== "" && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(patch.parentId)) throw new Error("Invalid parentId.");
  if (patch.assignees !== undefined && (!Array.isArray(patch.assignees) || patch.assignees.length > 100 || patch.assignees.some(v => !validLogin(v)))) throw new Error("Invalid assignees.");
  if (patch.assignee !== undefined && patch.assignee !== "" && !validLogin(patch.assignee)) throw new Error("Invalid assignee.");
  if (patch.rank !== undefined && !Number.isFinite(patch.rank)) throw new Error("Invalid rank.");
  if (patch.archived !== undefined && typeof patch.archived !== "boolean") throw new Error("Invalid archived value.");
  for (const key of ["labels", "blockedBy"]) if (patch[key] !== undefined && (!Array.isArray(patch[key]) || patch[key].length > 100 || patch[key].some(v => typeof v !== "string" || v.length > 100))) throw new Error(`Invalid ${key}.`);
  if (patch.note && !safePath(patch.note)) throw new Error("Use a safe Markdown related-note path.");
  if (patch.due && (!/^\d{4}-\d\d-\d\d$/.test(patch.due) || Number.isNaN(Date.parse(patch.due)) || new Date(patch.due).toISOString().slice(0, 10) !== patch.due)) throw new Error("Use a valid YYYY-MM-DD due date.");
}
function patchProperties(raw, changes) {
  const parsed = splitFrontmatter(raw, parseYaml), eol = raw.includes("\r\n") ? "\r\n" : "\n";
  if (!parsed.prefix) return `---${eol}${stringifyYaml(changes).trimEnd().replace(/\r?\n/g, eol)}${eol}---${eol}${raw}`;
  const match = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---/.exec(parsed.prefix);
  let yaml = match[1];
  if (yaml.trim().startsWith("{")) {
    // JSON is valid YAML. Edit individual values without reformatting other properties.
    const fields = new Map(); let i = yaml.indexOf("{") + 1;
    while (i < yaml.length) {
      while (/[\s,]/.test(yaml[i] || "") && i < yaml.length) i++;
      if (yaml[i] === "}") break;
      const key = /^"(?:[^"\\]|\\.)*"\s*:/.exec(yaml.slice(i));
      if (!key) throw new Error("Unsupported flow frontmatter; edit it in the source.");
      const name = JSON.parse(key[0].slice(0, key[0].lastIndexOf(":")).trim()); i += key[0].length;
      while (/\s/.test(yaml[i] || "") && i < yaml.length) i++;
      const start = i; let depth = 0, quoted = false, escaped = false;
      for (; i < yaml.length; i++) {
        const char = yaml[i];
        if (quoted) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === '"') quoted = false; continue; }
        if (char === '"') quoted = true;
        else if (char === "{" || char === "[") depth++;
        else if (char === "}" || char === "]") { if (!depth) break; depth--; }
        else if (char === "," && !depth) break;
      }
      if (fields.has(name)) throw new Error("Duplicate frontmatter key; preserve it for review.");
      let end = i; while (/\s/.test(yaml[end - 1] || "") && end > start) end--;
      fields.set(name, { start, end });
    }
    const edits = Object.entries(changes).filter(([key]) => fields.has(key)).map(([key, value]) => ({ ...fields.get(key), value: JSON.stringify(value) })).sort((a, b) => b.start - a.start);
    for (const edit of edits) yaml = yaml.slice(0, edit.start) + edit.value + yaml.slice(edit.end);
    const additions = Object.entries(changes).filter(([key]) => !fields.has(key));
    if (additions.length) { const end = yaml.lastIndexOf("}"); yaml = yaml.slice(0, end) + `${fields.size ? "," : ""}${additions.map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`).join(",")}` + yaml.slice(end); }
  } else {
    for (const [key, value] of Object.entries(changes)) {
      const lines = yaml.split(/\r?\n/), hits = lines.map((line, index) => line.startsWith(`${key}:`) ? index : -1).filter(index => index >= 0);
      if (hits.length > 1) throw new Error("Duplicate frontmatter key; preserve it for review.");
      const replacement = stringifyYaml({ [key]: value }).trimEnd().split(/\r?\n/);
      // A new key goes before the first top-level key that the canonical order puts after it (else at the end).
      if (!hits.length) {
        const after = lines.findIndex(line => { const name = /^([^\s#-][^:]*):/.exec(line)?.[1]?.trim(); return name !== undefined && propertyRank(name) > propertyRank(key); });
        lines.splice(after === -1 ? lines.length : after, 0, ...replacement);
      }
      else {
        const start = hits[0]; let end = start + 1;
        while (end < lines.length && (/^\s+\S/.test(lines[end]) || /^-\s/.test(lines[end]))) end++;
        const comment = /\s+#.*$/.exec(lines[start]); if (comment && replacement.length === 1) replacement[0] += comment[0];
        lines.splice(start, end - start, ...replacement);
      }
      yaml = lines.join(eol);
    }
  }
  const wanted = { ...parsed.properties, ...changes }, checked = parseYaml(yaml);
  for (const key of new Set([...Object.keys(wanted), ...Object.keys(checked || {})])) if (JSON.stringify(wanted[key]) !== JSON.stringify(checked?.[key])) throw new Error("Cannot safely patch this frontmatter; edit the source instead.");
  const at = parsed.prefix.indexOf(match[1], parsed.prefix.indexOf("\n") + 1);
  return parsed.prefix.slice(0, at) + yaml + parsed.prefix.slice(at + match[1].length) + parsed.body;
}
class WorkspaceService {
  constructor(plugin) {
    this.version = 1; this.plugin = plugin; this.app = plugin.app; this.scope = clone(DEFAULT_SCOPE); this.records = new Map(); this.files = new Map(); this.documents = new Map(); this.roster = [];
    this.scopeError = ""; this.diagnostics = []; this.running = null; this.pending = false; this.disposed = false; this.persisted = null; this.queue = Promise.resolve(); this.personalPaths = new Set();
    // Record IDs seen moving into an archive (kept in this observer's index) and old paths of moves seen this session.
    this.archivedIds = new Set(); this.archivedMoves = new Set(); this.movedPaths = null;
    // Record IDs of pages deleted on the shared branch (also in archivedIds, which hides their threads).
    this.deletedIds = new Set();
    // History: the reader and packer, the pending flush, and tasks whose explicit action explains their next change.
    this.historyStore = new HistoryStore(this.app.vault.adapter, { cache: this.localFile("history-entries.json"), logger: plugin.logger });
    this.sharedIndex = null; this.flushPlan = null; this.flushing = null; this.flushes = 0; this.explained = new Map();
    this.packTimer = null; this.packStarted = false; this.packResult = null;
    // Relations that follow moves: tasks whose title changed on this device (their subtasks' meta lines name them) and
    // the pending repair of stored paths; movesSeen invalidates the cached baseline projection when moves arrive.
    this.repairTimer = null; this.movesSeen = 0; this.parentTitles = null;
  }
  get actor() { return this.plugin.getActor(); }
  // A device-local file in Identity's plugin folder (never shared: TeamHub's .gitignore shares only the plugin builds).
  localFile(name) {
    const dir = this.plugin.manifest?.dir || `${this.app.vault.configDir || ".obsidian"}/plugins/orbit-identity`;
    return `${dir}/${name}`;
  }
  // This device's index snapshot of an observer (0.1.0): device-local, compact JSON. Builds before 0.1.0 wrote it to the
  // store (state/index/<login>.json), where every scan's rewrite of about 0.5 MB went through Git to every device; this
  // build only reads that shared copy (it may still come from the account's older devices) and never writes it.
  localIndexPath(actor) { return this.localFile(`index/${actor}.json`); }
  sharedIndexPath(actor) { return `${place("index")}/${actor}.json`; }
  members() { return this.plugin.getMembers?.() || this.plugin.api?.getMembers?.() || [...this.roster, ...this.plugin.journal.list("member").map(record => ({ id: record.id, ...record.values }))]; }
  enqueue(operation) { const result = this.queue.then(operation); this.queue = result.catch(() => {}); return result; }
  allowedSource(path) {
    if (!inScope(path, this.scope) && !(safePath(path) && this.personalPaths.has(path) && !this.scope.excludedFolders.some(folder => within(path, folder)))) return false;
    try { this.plugin.validateNotePath(path); return true; } catch { return false; }
  }
  // Records as consumers see them: a task's related documents and source note at their current paths (stored paths
  // follow renames and moves through Identity's PathMoves; see follow()).
  get(id) { const record = this.records.get(id); return record ? this.followed(clone(record)) : null; }
  list() { return [...this.records.values()].map(record => this.followed(clone(record))); }
  // Where the document stored as `path` lives now: the moved path when it is a safe, unarchived note, else `path`.
  // `hint` ({ target, path } from metaHints) is where the task's readable meta line points for it, used only when no
  // recorded move explains a path that is gone and Obsidian rewrote that link (its target is not the one Board renders
  // for the stored path) to a note of the same file name: a move to another folder. A link that Board wrote itself, or
  // one Obsidian's file-name fallback resolves to an unrelated note, never relinks.
  follow(path, hint = null) {
    if (typeof path !== "string" || !path) return path;
    let next = null;
    try { next = this.plugin.moves?.resolve?.(path) ?? null; } catch { next = null; }
    if (next && next !== path && safeNotePath(next) && !archivedPath(next, this.app)) return next;
    const vault = this.app.vault;
    const name = value => value.split("/").at(-1), to = hint?.path;
    return to && to !== path && hint.target !== path && name(to) === name(path) && !next && !vault.getAbstractFileByPath(path) && safeNotePath(to) && !archivedPath(to, this.app) && vault.getAbstractFileByPath(to) ? to : path;
  }
  // The documents that a member task's meta line links ("文档：[name](target) · …"), in order: { target (decoded, as
  // written), path (as Obsidian resolves it from the task note now, "" when it cannot) }. The line lists the task's
  // `links` in their stored order.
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
  // Follows a record's (a copy's) linked documents and its related note in place; an inline task's note is its source.
  followed(record) {
    const values = record?.values;
    if (!values) return record;
    if (Array.isArray(values.links) && values.links.length) values.links = this.followLinks(values.links, record.source?.personal ? this.metaHints(record.source.text, record.source.path) : []);
    if (typeof values.note === "string" && values.note && values.note !== record.source?.path) values.note = this.follow(values.note);
    return record;
  }
  // The stored paths of one task's data (member task JSON or index values) that moved: { links?, note? }, or null.
  // `hints` are the meta line's documents (metaHints).
  staleRelations(data, hints = []) {
    const patch = {};
    if (Array.isArray(data?.links) && data.links.length) { const links = this.followLinks(data.links, hints); if (stable(links) !== stable(data.links)) patch.links = links; }
    if (typeof data?.note === "string" && data.note) { const note = this.follow(data.note); if (note !== data.note && safePath(note)) patch.note = note; }
    return Object.keys(patch).length ? patch : null;
  }
  // includeArchived only reveals records flagged orbit_archived; sources under Archive are never scanned or returned.
  // Newest first (0.1.0): by `createdAt`, else a timestamp rank, else the higher rank; records without either keep their order.
  query({ member = "", status = "", kind = "", text = "", includeArchived = false } = {}) {
    const who = member === "@me" ? this.actor : member;
    return this.list().filter(r => (!member || (who && (r.assignees.includes(who) || (!r.assignees.length && r.values.owner === who))))
      && (!status || r.values.status === status) && (!kind || r.nativeKind === kind)
      && (includeArchived || !r.values.archived) && (!text || `${r.values.title} ${r.source.path}`.toLowerCase().includes(text.toLowerCase())))
      .map((record, index) => ({ record, index, key: createdKey(record) }))
      .sort((a, b) => a.key[0] - b.key[0] || b.key[1] - a.key[1] || a.index - b.index)
      .map(item => item.record);
  }
  async start() {
    this.plugin.registerEvent(this.app.vault.on("create", file => {
      if (file.path === place("scope")) { void this.loadScope().then(() => this.schedule()).catch(e => this.fail(e)); return; }
      if (this.allowedSource(file.path)) this.schedule();
    }));
    this.plugin.registerEvent(this.app.vault.on("modify", file => {
      if (file.path === place("scope")) { void this.loadScope().then(() => this.schedule()).catch(e => this.fail(e)); return; }
      if (this.allowedSource(file.path) || file.path === this.scope.rosterSource) this.schedule();
    }));
    this.plugin.registerEvent(this.app.vault.on("delete", file => {
      if (file.path === place("scope")) { this.scopeError = "Shared scope settings were removed. Restore and review them before scanning."; this.fail(new Error(this.scopeError)); return; }
      // A deleted source, or the first half of a synced move, leaves the live index at once.
      if (this.dropSource(file.path) || this.allowedSource(file.path)) this.schedule();
    }));
    this.plugin.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (oldPath === place("scope") || file.path === place("scope")) { void this.loadScope().then(() => this.schedule()).catch(e => this.fail(e)); return; }
      if (hiddenPath(oldPath) && hiddenPath(file.path)) return; // Dot folders are tool data, never sources.
      if (validLogin(this.actor)) this.scheduleRepair(); // This device moved it: repair this member's task file at once.
      // A move into Archive, Excluded files, a hidden or an excluded folder drops the old records immediately.
      if (this.allowedSource(Array.isArray(file.children) ? `${file.path}/orbit-scope-probe.md` : file.path)) { this.schedule(); return; }
      if (this.dropSource(oldPath, file.path)) this.schedule();
    }));
    // A page deleted on the shared branch (Identity's document lifecycle): the scan that already dropped its items now
    // writes the index at once, so the observer's snapshot does not keep them.
    this.plugin.registerEvent(this.app.workspace.on("orbit-identity:lifecycle", () => { if (!this.disposed) this.schedule(); }));
    // New moves (Git or this session) change where stored paths resolve: views re-read the records, no rescan needed.
    this.plugin.registerEvent(this.app.workspace.on("orbit-moves:changed", () => {
      if (this.disposed) return;
      this.movesSeen++; this.app.workspace.trigger("orbit-workspace:changed");
      if (validLogin(this.actor)) this.scheduleRepair(); // Moves from Git or this session: repair this member's own file.
    }));
    await this.loadScope();
    if (this.actor) { await this.ensureStore(); await this.mirrorLegacy(); }
    await this.loadArchived();
    await this.scan();
    this.schedulePacking();
  }
  // Removes every record, signature and document under oldPath without waiting for the debounced scan.
  // A destination in Archive or Excluded files marks the IDs as archived for Posts, Comments and history.
  dropSource(oldPath, newPath = "") {
    if (typeof oldPath !== "string" || !oldPath || hiddenPath(oldPath)) return false;
    const gone = path => within(path, oldPath);
    this.movedPaths?.add(oldPath); // A scan already in flight must not restore it.
    const paths = [...new Set([...this.files.keys(), ...this.documents.keys()])].filter(gone);
    const ids = [...this.records.values()].filter(record => gone(record.source.path)).map(record => record.id);
    if (!paths.length && !ids.length) return false;
    if (newPath && archivedPath(newPath, this.app)) {
      for (const path of paths) this.archivedMoves.add(path);
      for (const id of ids) this.archivedIds.add(id);
    }
    for (const id of ids) this.records.delete(id);
    for (const path of paths) { this.files.delete(path); this.documents.delete(path); }
    linkChildren([...this.records.values()]);
    this.app.workspace.trigger("orbit-workspace:changed");
    return true;
  }
  // True when a source that left the index now sits in an archive: a move seen this session, or the archive layout
  // Archive/<batch>/<original path> after a synced or offline move. Only vault paths are compared; nothing archived is read.
  movedToArchive(path) {
    const vault = this.app.vault;
    if (typeof path !== "string" || !path || vault.getAbstractFileByPath(path)) return false;
    if (this.archivedMoves.has(path)) return true;
    for (const root of vault.getRoot?.()?.children || []) {
      if (!Array.isArray(root.children) || !archivedPath(root.path, this.app)) continue;
      if (vault.getAbstractFileByPath(`${root.path}/${path}`)) return true;
      if (root.children.some(batch => Array.isArray(batch.children) && vault.getAbstractFileByPath(`${batch.path}/${path}`))) return true;
    }
    return false;
  }
  // True when the page at `path` was deleted on the shared branch and no move explains it (Identity's document
  // lifecycle). A page that is merely missing here (mid-sync, not committed yet) is not deleted.
  sourceDeleted(path) {
    if (typeof path !== "string" || !path || this.app.vault.getAbstractFileByPath(path)) return false;
    try { const lifecycle = this.plugin.lifecycle || this.plugin.api?.documentLifecycle; return lifecycle?.status?.(path)?.state === "deleted"; } catch { return false; }
  }
  // Restores the IDs this observer saw moving into an archive, so Posts hides their threads from the first render.
  async loadArchived() {
    if (!validLogin(this.actor)) return;
    try {
      const previous = await this.storedIndex(this.actor);
      for (const id of Array.isArray(previous?.archived) ? previous.archived : []) if (typeof id === "string") this.archivedIds.add(id);
    } catch { /* persistIndex reports an unreadable prior index. */ }
  }
  fail(error) { this.diagnostics = [error.message]; this.app.workspace.trigger("orbit-workspace:changed"); }
  schedule() {
    if (this.disposed) return;
    clearTimeout(this.timer); this.timer = setTimeout(() => { void this.scan().catch(e => this.fail(e)); }, 900);
  }
  async loadScope() {
    const generation = this.scopeLoad = (this.scopeLoad || 0) + 1;
    this.scopeError = "Shared scope is being validated; wait before scanning or writing.";
    try {
      const path = place("scope"); assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), path);
      const exists = await this.app.vault.adapter.exists(path);
      if (!exists && this.scopeConfigured) throw new Error("Settings disappeared. Restore the reviewed scope.");
      const next = exists ? validateScope(JSON.parse(await this.app.vault.adapter.read(path))) : clone(DEFAULT_SCOPE);
      if (generation !== this.scopeLoad) return;
      this.scope = next; this.scopeConfigured = exists; this.scopeError = "";
    } catch (error) {
      if (generation !== this.scopeLoad) return;
      this.scopeError = `Shared scope is invalid: ${error.message}`; this.fail(new Error(this.scopeError)); throw new Error(this.scopeError);
    }
  }
  async configure(scope) {
    const next = validateScope({ ...this.scope, ...scope }); await this.ensureStore();
    const p = place("scope"); assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), p);
    if (await this.app.vault.adapter.exists(p)) JSON.parse(await this.app.vault.adapter.read(p));
    await this.app.vault.adapter.write(p, `${JSON.stringify(next, null, 2)}\n`); await this.loadScope(); await this.scan(); return clone(this.scope);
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
  async ensureStore() {
    this.assertWrite();
    const layout = currentLayout(), root = storeRoot();
    // Layout 1 keeps today's folders; layout 2 adds its group folders, each with a README, before the places in them.
    for (const folder of readmeFolders(layout)) {
      await this.ensureFolder(folder);
      const path = `${folder}/README.md`;
      if (!await this.app.vault.adapter.exists(path)) {
        await this.app.vault.create(path, `---\nadded: ${localDate()}\nupdated: ${localDate()}\nworkspace: agent\n---\n\n${storeReadme(layout, root, folder)}`);
      }
    }
    const base = place("tasksBase");
    if (!await this.app.vault.adapter.exists(base)) await this.app.vault.create(base, BASE());
  }
  async mirrorLegacy() {
    // Copy validated immutable events byte-for-byte. Never delete or rewrite the old journal.
    this.assertWrite(); const adapter = this.app.vault.adapter;
    if (!await adapter.exists(LEGACY_ROOT)) return;
    await this.plugin.journal.load(); this.assertWrite();
    const listing = await adapter.list(LEGACY_ROOT);
    for (const oldPath of listing.files.filter(p => /\/[0-9a-f-]{36}\.json$/.test(p))) {
      assertPhysicalPath(adapter.getBasePath?.(), oldPath, { allowHiddenRoots: [".orbit-collab"] });
      const raw = await adapter.read(oldPath); let at = ""; try { at = JSON.parse(raw).at; } catch { /* Filed by name below. */ }
      const name = oldPath.split("/").at(-1), target = currentLayout() === 2 ? eventPath({ id: name.slice(0, -".json".length), at }) : `${place("events")}/${name}`;
      if (await adapter.exists(target)) {
        if (await adapter.read(target) !== raw) throw new Error("Agent and legacy event copies differ; keep both and review.");
      } else { await this.ensureFolder(target.slice(0, target.lastIndexOf("/"))); await adapter.write(target, raw); }
    }
    await this.plugin.journal.load();
  }
  assertWrite() {
    if (this.plugin.storeMoving) throw new Error("Orbit is moving its shared records to the new store layout. Try again in a moment.");
    if (this.plugin.settingsTrusted === false) throw new Error("Local exclusions are unavailable; repair settings before writing.");
    if (this.scopeError) throw new Error(this.scopeError);
    if (this.disposed || this.plugin.disposed || !validLogin(this.actor)) throw new Error("Refresh your Git identity before writing collaboration data.");
    if (this.plugin.journal.errors().length) throw new Error("Resolve journal diagnostics before writing.");
  }
  scan() {
    // While Identity moves the store nothing is scanned: sources and the index move; the switch scans again.
    if (this.disposed || this.plugin.storeMoving) return Promise.resolve();
    if (this.running) { this.pending = true; return this.running; }
    this.running = (async () => {
      do { this.pending = false; await this.scanOnce(); } while (this.pending && !this.disposed);
    })().catch(error => { this.fail(error); throw error; }).finally(() => { this.running = null; });
    return this.running;
  }
  async syncRoster() {
    if (!this.scope.rosterSource) { this.roster = []; return; }
    const path = this.scope.rosterSource;
    if (!safePath(path)) throw new Error("Unsafe roster source.");
    this.plugin.validateNotePath(path);
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || file.stat.size > 1048576) throw new Error("Roster source is missing or too large.");
    const raw = await this.app.vault.read(file);
    if (/^(<<<<<<<|=======|>>>>>>>)(?:\s|$)/m.test(raw)) throw new Error("Resolve roster source conflicts before refreshing members.");
    const members = new Map();
    for (const match of raw.matchAll(/^\|\s*`([A-Za-z0-9-]+)`\s*\|/gm)) {
      const id = match[1].toLowerCase(); if (validLogin(id)) members.set(id, { id, label: match[1], source: "roster" });
    }
    if (!members.size) throw new Error("Roster contains no table rows with a backtick-quoted GitHub login in the first column.");
    this.roster = [...members.values()].sort((a, b) => a.id.localeCompare(b.id));
    if (this.actor) {
      await this.ensureStore(); const target = place("members");
      assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), target);
      const next = `${JSON.stringify({ schema: 1, source: path, sourceHash: digest(raw), members: this.roster }, null, 2)}\n`;
      const previous = await this.app.vault.adapter.exists(target) ? await this.app.vault.adapter.read(target) : null;
      if (previous) JSON.parse(previous);
      if (previous !== next) await this.app.vault.adapter.write(target, next);
    }
  }
  async scanOnce() {
    const span = this.plugin.logger?.span?.("workspace.scan");
    try { return await this.scanSources(); }
    catch (error) { this.plugin.logger?.warn?.("workspace.scan-failed", { error: error?.message }); throw error; }
    finally { span?.end({ files: this.files.size, items: this.records.size }); }
  }
  async scanSources() {
    if (this.scopeError) throw new Error(this.scopeError);
    if (this.plugin.settingsTrusted === false) throw new Error("Local exclusions are unavailable; scanning is stopped.");
    const generation = this.scopeLoad || 0;
    const checkScope = () => { if (this.scopeError || generation !== (this.scopeLoad || 0)) throw new Error(this.scopeError || "Watched scope changed during scanning. Refresh before continuing."); };
    // Sources deleted or moved out of scope while this scan runs stay dropped in its result, without a diagnostic.
    const moved = this.movedPaths = new Set(), left = path => [...moved].some(prefix => within(path, prefix));
    await this.syncRoster(); checkScope();
    const sourceFiles = this.app.vault.getMarkdownFiles().filter(file => this.allowedSource(file.path));
    if (sourceFiles.length > this.scope.maxFiles) throw new Error("Watched scope exceeds 5000 notes. Narrow the folders before scanning.");
    const next = new Map(), signatures = new Map(), documents = new Map(), errors = [];
    // Incremental: a note whose size and times in Obsidian's index are unchanged since its last clean parse, for the same
    // members and store layout, reuses that parse (copies of its records) without being read again. A note that failed
    // is read and parsed again on every scan, so its diagnostic stays exact.
    const members = this.members(), context = `${currentLayout()}\0${JSON.stringify(members)}`, parsed = this.parsed ||= new Map();
    const listedPaths = new Set(sourceFiles.map(file => file.path));
    for (const path of [...parsed.keys()]) if (!listedPaths.has(path)) parsed.delete(path);
    for (const file of sourceFiles) {
      if (this.disposed) return;
      checkScope();
      const listed = file.path;
      try {
        if (file.stat.size > this.scope.maxFileBytes) throw new Error("Source exceeds 1 MiB; narrow or split it.");
        const path = file.path;
        if (!this.allowedSource(path)) throw new Error("Source left the watched scope before reading.");
        // Without a modification time (synthetic adapters) nothing is reused.
        const stampOf = () => Number.isFinite(file.stat?.mtime) && file.stat.mtime > 0 ? `${file.stat.size}:${file.stat.mtime}:${file.stat.ctime}\0${context}` : null;
        const stamp = stampOf(), earlier = stamp ? parsed.get(path) : null;
        let parse = earlier?.stamp === stamp ? earlier : null;
        if (!parse) {
          parsed.delete(path);
          const raw = await this.app.vault.read(file); checkScope();
          if (file.path !== path || this.app.vault.getAbstractFileByPath(path) !== file || !this.allowedSource(path)) throw new Error("Source moved or was replaced during scanning; refresh the scope.");
          if (Buffer.byteLength(raw, "utf8") > this.scope.maxFileBytes) throw new Error("Source exceeds 1 MiB; narrow or split it.");
          const records = scanMarkdown(path, raw, parseYaml, members);
          const properties = splitFrontmatter(raw, parseYaml).properties;
          const documentKey = properties.orbit_document_id || "";
          if (documentKey && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(documentKey)) throw new Error("Invalid orbit_document_id; review the source identity.");
          parse = { stamp, records: structuredClone(records), document: { ...this.documentSnapshot(path, raw), documentKey }, signature: digest(raw) };
          // A note read while its stamp changed is parsed again next time.
          if (stamp && stampOf() === stamp) parsed.set(path, parse);
        } else if (this.app.vault.getAbstractFileByPath(path) !== file) throw new Error("Source moved or was replaced during scanning; refresh the scope.");
        const records = structuredClone(parse.records);
        documents.set(path, { ...structuredClone(parse.document), file });
        for (const record of records) {
          if (next.has(record.id)) throw new Error(`Duplicate task/block ID ${record.id}. Keep both sources and resolve the ID before editing.`);
          next.set(record.id, record);
          if (next.size > 10000) throw new Error("More than 10000 indexed items; narrow the watched folders.");
        }
        signatures.set(file.path, parse.signature);
      } catch (e) { parsed.delete(listed); if (!left(listed)) errors.push(`${file.path}: ${e.message}`); }
    }
    if (errors.length) { this.diagnostics = errors; this.app.workspace.trigger("orbit-workspace:changed"); return; }
    // Validate parent chains across files as well as within each personal task note.
    for (const record of next.values()) if (record.source.managed) {
      const seen = new Set([record.id]); let parentId = record.values.parentId || "", depth = 0;
      while (parentId) {
        if (seen.has(parentId)) { errors.push(`${record.source.path}: task parents form a cycle.`); break; }
        seen.add(parentId);
        const parent = next.get(parentId) || this.plugin.journal.get("task", parentId);
        if (!parent || Object.keys(parent.conflicts || {}).length) { errors.push(`${record.source.path}: task parent is missing or conflicted.`); break; }
        depth++; parentId = parent.values.parentId || "";
      }
      record.depth = depth; record.parentId = record.values.parentId || "";
    }
    if (errors.length) { this.diagnostics = errors; this.app.workspace.trigger("orbit-workspace:changed"); return; }
    // Reconcile the checkbox and Bases property only in our explicit task-note format.
    // A first observation does not guess which side won a pre-existing disagreement.
    for (const record of next.values()) {
      const before = this.records.get(record.id);
      if (!record.source.managed || !before || before.source.documentHash === record.source.documentHash || left(record.source.path)) continue;
      const checkboxChanged = record.source.checkbox !== before.source.checkbox;
      const propertyChanged = record.values.status !== before.values.status;
      if (checkboxChanged && propertyChanged && (record.values.status === "done") !== (record.source.checkStatus === "done")) {
        errors.push(`${record.source.path}: checkbox and status changed incompatibly; review both values.`); continue;
      }
      const completionMismatch = (record.values.status === "done") !== (record.source.checkStatus === "done");
      const reposition = record.source.personal && propertyChanged && record.source.section !== record.values.status;
      if ((checkboxChanged !== propertyChanged && completionMismatch) || reposition) {
        if (!canEdit(record, this.actor, { admin: false })) continue; // An observer (an admin too) does not reconcile an owner-only task.
        try {
          const desired = checkboxChanged && !propertyChanged && completionMismatch ? record.source.checkStatus : record.values.status;
          await this.writeManaged(record, { status: desired }, "native-bases-reconcile", null);
          this.pending = true; return;
        } catch (e) { errors.push(`${record.source.path}: ${e.message}`); }
      }
    }
    if (errors.length) { this.diagnostics = errors; this.app.workspace.trigger("orbit-workspace:changed"); return; }
    for (const [id, record] of next) if (left(record.source.path)) next.delete(id);
    for (const path of [...signatures.keys()]) if (left(path)) { signatures.delete(path); documents.delete(path); }
    linkChildren([...next.values()]); // childIds and progress span files: member subtasks and nested inline todos.
    checkScope(); this.records = next; this.files = signatures; this.documents = documents; this.diagnostics = [];
    // The first scan, and any scan that sees a parent task's title change (here or synced), repairs this member's file.
    const titles = stable([...new Set([...next.values()].filter(record => record.source.personal && record.values.parentId).map(record => record.values.parentId))].sort().map(id => [id, next.get(id)?.values.title ?? null]));
    if (titles !== this.parentTitles && validLogin(this.actor)) this.scheduleRepair();
    this.parentTitles = titles;
    if (this.actor) {
      try { await this.persistIndex(); } catch (e) { this.diagnostics.push(`Agent index/history: ${e.message}`); }
    }
    this.app.workspace.trigger("orbit-workspace:changed");
  }
  // The index snapshot is this device's baseline. A scan that differs from it only outside observedItem writes nothing;
  // a meaningful change schedules one flush. The first index and a move into an archive are written at once, pending
  // changes first, because writing the snapshot moves the baseline.
  async persistIndex() {
    const actor = this.actor, generation = this.scopeLoad || 0;
    if (this.flushing) await this.flushing.catch(() => {}); // Never compare against a baseline a flush is moving.
    this.assertActor(actor); if (generation !== (this.scopeLoad || 0)) throw new Error("Scope changed before index persistence.");
    let baseline = this.persisted?.observer === actor ? this.persisted : null;
    if (!baseline) baseline = this.persisted = await this.storedIndex(actor);
    const items = this.list(), plan = baseline && this.observation(baseline, items);
    if (!plan || plan.archived.length || plan.deleted.length) { this.cancelFlush(); return this.commitHistory({ actor, generation, items }); }
    if (!plan.changed.length) { this.cancelFlush(); return; } // A change and its reversal leave nothing to record.
    this.scheduleFlush(actor, generation, plan.signature);
  }
  // The newer of this device's snapshot and the shared one that builds before 0.1.0 write (by observedAt), or null. The
  // shared copy is parsed again only when its size or time changes.
  async storedIndex(actor) {
    const adapter = this.app.vault.adapter, valid = stored => stored?.schema === 1 && Array.isArray(stored.items) && stored.observer === actor;
    let local = null;
    try { if (await adapter.exists(this.localIndexPath(actor))) local = JSON.parse(await adapter.read(this.localIndexPath(actor))); } catch { local = null; }
    if (local && !valid(local)) local = null;
    const path = this.sharedIndexPath(actor); assertPhysicalPath(adapter.getBasePath?.(), path);
    let shared = null;
    const stat = this.app.vault.getAbstractFileByPath?.(path)?.stat || (typeof adapter.stat === "function" ? await adapter.stat(path).catch(() => null) : null);
    const key = stat ? `${path}:${stat.size}:${stat.mtime}` : "";
    if (key && this.sharedIndex?.key === key) shared = this.sharedIndex.value;
    else if (await adapter.exists(path)) {
      const span = this.plugin.logger?.span?.("index.shared-read");
      shared = JSON.parse(await adapter.read(path));
      span?.end({ bytes: stat?.size || 0 });
      if (!valid(shared)) { if (local) shared = null; else throw new Error("Invalid prior index; preserve it and repair before replacement."); }
      this.sharedIndex = key ? { key, value: shared } : null;
    }
    if (!local) return shared;
    if (!shared) return local;
    return String(shared.observedAt) > String(local.observedAt) ? shared : local;
  }
  async writeLocalIndex(actor, snapshot) {
    const adapter = this.app.vault.adapter, path = this.localIndexPath(actor), folder = path.slice(0, path.lastIndexOf("/"));
    if (typeof adapter.mkdir === "function" && !await adapter.exists(folder)) await adapter.mkdir(folder);
    await adapter.write(path, `${JSON.stringify(snapshot)}\n`);
  }
  // Baseline against current items by observedItem: meaningful changes, and removed records whose source moved into
  // an archive (one compact observation of their IDs, never full snapshots).
  observation(baseline, items) {
    // Both sides compare with their related notes at today's paths, so a move (and the repair that stores the new path)
    // is no observed change; the move itself shows in the item's history from moves.history.
    const project = item => stable(observedItem(this.followed(clone(item))));
    if (this.baselineView?.snapshot !== baseline || this.baselineView.moves !== this.movesSeen) this.baselineView = { snapshot: baseline, moves: this.movesSeen,
      items: new Map(baseline.items.map(item => [item.id, item])), projected: new Map(baseline.items.map(item => [item.id, project(item)])) };
    const { items: oldItems, projected } = this.baselineView, newItems = new Map(items.map(item => [item.id, item]));
    const current = new Map(items.map(item => [item.id, project(item)]));
    const changed = [...new Set([...projected.keys(), ...current.keys()])].filter(id => projected.get(id) !== current.get(id));
    for (const id of Array.isArray(baseline.archived) ? baseline.archived : []) if (typeof id === "string") this.archivedIds.add(id);
    for (const id of newItems.keys()) { this.archivedIds.delete(id); this.deletedIds.delete(id); } // A restored source is live again.
    const archived = changed.filter(id => !newItems.has(id) && ((this.archivedIds.has(id) && !this.deletedIds.has(id)) || this.movedToArchive(oldItems.get(id)?.source?.path)));
    // Items of a page deleted on the shared branch are archived with it: they leave the snapshot at once and their
    // threads leave Posts and reminders; a restored page brings them back (above).
    const deleted = changed.filter(id => !newItems.has(id) && !archived.includes(id) && (this.deletedIds.has(id) || this.sourceDeleted(oldItems.get(id)?.source?.path)));
    for (const id of [...archived, ...deleted]) this.archivedIds.add(id);
    for (const id of deleted) this.deletedIds.add(id);
    const rest = changed.filter(id => !archived.includes(id) && !deleted.includes(id));
    return { oldItems, newItems, archived, deleted, changed: rest, signature: stable(rest.map(id => [id, current.get(id) ?? null])) };
  }
  // Writes, for one view of the items, the observation against the baseline, then a move into an archive, then the
  // snapshot that moves the baseline. While unloading Identity has already cleared the actor, so the flush keeps the
  // captured one; a lost final flush is recorded against the older baseline at the next start.
  async commitHistory({ actor, generation, items, final = false }) {
    const unloading = () => final || this.disposed || this.plugin.disposed;
    const check = () => {
      if (!unloading()) this.assertActor(actor);
      else if (this.plugin.settingsTrusted === false || this.scopeError || !validLogin(actor) || this.plugin.journal.errors().length) throw new Error("Collaboration data is not writable; the history flush stopped.");
      if (generation !== (this.scopeLoad || 0)) throw new Error("Scope changed before index persistence.");
    };
    check(); if (!unloading()) await this.ensureStore();
    const stored = await this.storedIndex(actor); check();
    // A plugin reload on this device may have written a newer snapshot than the one in memory.
    const memory = this.persisted?.observer === actor ? this.persisted : null;
    const baseline = !memory || (stored && String(stored.observedAt) > String(memory.observedAt)) ? stored : memory;
    const plan = baseline ? this.observation(baseline, items) : { oldItems: new Map(), newItems: new Map(items.map(item => [item.id, item])), archived: [], deleted: [], changed: items.map(item => item.id) };
    if (baseline && !plan.changed.length && !plan.archived.length && !plan.deleted.length) { this.persisted = baseline; return; }
    // An item without a stable identity gets a new ID when it is edited, so its appearance or removal would read as an
    // edit of another item: it is recorded only while its ID holds.
    const sameId = id => plan.oldItems.has(id) && plan.newItems.has(id), stableItem = id => (plan.oldItems.get(id) || plan.newItems.get(id))?.source?.stable !== false;
    let kept = plan.changed.filter(id => (sameId(id) || stableItem(id)) && !this.explained.has(id) && involved(plan.oldItems.get(id), plan.newItems.get(id), actor));
    const records = [];
    // 0.1.0 records only what changed: an item that changed keeps its ID and only the changed fields on both sides
    // (history-store.js changedPair); an item that appeared or left keeps its whole projection. Each device keeps its own
    // baseline, so another device of the same account may already have recorded the same change: a change equal to the
    // account's newest record of that item is not written again.
    const pairs = new Map(kept.filter(sameId).map(id => [id, changedPair(observedItem(plan.oldItems.get(id)), observedItem(plan.newItems.get(id)))]));
    if (baseline && pairs.size) {
      let latest = new Map();
      try { latest = await this.historyStore.latest([...pairs.keys()], actor); } catch (error) { this.plugin.logger?.warn?.("history.latest-failed", { error: error.message }); }
      kept = kept.filter(id => !pairs.has(id) || !latest.has(id) || !sameChange(latest.get(id), id, pairs.get(id)));
      check();
    }
    if (kept.length) records.push({ action: baseline ? "source-observation" : "initial-index", actor: null,
      before: kept.filter(id => plan.oldItems.has(id)).map(id => pairs.get(id)?.[0] || observedItem(plan.oldItems.get(id))),
      after: kept.filter(id => plan.newItems.has(id)).map(id => pairs.get(id)?.[1] || observedItem(plan.newItems.get(id))),
      ...(pairs.size && baseline ? { changes: "fields" } : {}), note: OBSERVED });
    if (plan.archived.length) records.push({ action: "moved-to-archive", actor: null, ids: plan.archived, note: "Observed sources moving into an archive; their records left the live index." });
    if (plan.deleted.length) records.push({ action: "source-deleted", actor: null, ids: plan.deleted, note: "Observed sources deleted on the shared branch; their records left the live index and count as archived." });
    for (const record of records) { check(); await this.appendHistory(actor, record, check); }
    const snapshot = { schema: 1, observer: actor, observedAt: new Date().toISOString(), scope: this.scope, items, ...(this.archivedIds.size ? { archived: [...this.archivedIds].slice(-10000) } : {}) };
    check(); await this.writeLocalIndex(actor, snapshot); this.persisted = snapshot;
    // An explanation is spent on the flush that sees its task change, or dropped after one more flush.
    const changed = new Set(plan.changed);
    for (const [id, flush] of this.explained) if (changed.has(id) || flush < this.flushes) this.explained.delete(id);
    this.flushes++;
  }
  scheduleFlush(actor, generation, signature) {
    const pending = this.flushPlan, same = pending?.actor === actor && pending.generation === generation;
    if (same && pending.signature === signature) return; // Nothing new since the last scan.
    const now = Date.now(), first = same ? pending.first : now;
    clearTimeout(pending?.timer);
    const timer = setTimeout(() => { void this.flushHistory().catch(error => this.historyFailed(error)); }, Math.max(0, Math.min(FLUSH_DELAY_MS, first + FLUSH_MAX_MS - now)));
    timer?.unref?.(); // A pending flush never keeps a Node process alive.
    this.flushPlan = { actor, generation, signature, first, timer };
  }
  cancelFlush() { clearTimeout(this.flushPlan?.timer); this.flushPlan = null; }
  async flushHistory({ final = false } = {}) {
    const plan = this.flushPlan; if (!plan) return;
    while (this.running || this.flushing) await (this.running || this.flushing).catch(() => {});
    if (this.flushPlan !== plan) return; // A later scan rescheduled it.
    this.cancelFlush();
    // A scope or identity change cancels the flush; the baseline stays, so the next scan schedules the changes again.
    if (plan.generation !== (this.scopeLoad || 0) || (!final && !this.disposed && this.actor !== plan.actor)) return;
    this.flushing = this.commitHistory({ actor: plan.actor, generation: plan.generation, items: this.list(), final }).finally(() => { this.flushing = null; });
    return this.flushing;
  }
  historyFailed(error) {
    if (this.disposed) return;
    this.diagnostics = [...this.diagnostics, `Agent index/history: ${error.message}`]; this.app.workspace.trigger("orbit-workspace:changed");
  }
  async audit(data) {
    this.assertWrite(); const observer = this.actor;
    const id = await this.appendHistory(observer, data, () => this.assertActor(observer));
    // The completed record says what happened, so the next flush leaves this task out of its observation.
    if (typeof data.taskId === "string" && /-completed$/.test(data.action || "")) this.explained.set(data.taskId, this.flushes);
    return id;
  }
  // A record is written under a temporary name that no reader lists, then renamed, so a crash never leaves a record
  // cut short (older builds would fail to read it). Packing removes temporary files left for more than a day.
  async appendHistory(observer, data, check) {
    const adapter = this.app.vault.adapter, id = newId(), record = { schema: 1, id, observedBy: observer, at: new Date().toISOString(), ...data };
    // Layout 2 files the record in the month folder of its own time.
    const path = recordAt("history", id, record.at), temporary = `${path}.tmp`, text = `${JSON.stringify(record, null, 2)}\n`;
    if (await adapter.exists(path) || await adapter.exists(temporary)) throw new Error("History UUID collision; nothing was overwritten.");
    await this.ensureFolder(path.slice(0, path.lastIndexOf("/")));
    check();
    if (typeof adapter.rename !== "function") { await adapter.write(path, text); return id; } // In-memory test adapters only.
    await adapter.write(temporary, text);
    await adapter.rename(temporary, path);
    return id;
  }
  // Newest first, from loose records and packs; no capacity limit.
  async history(id, limit = 50) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("History limit must be 1–500.");
    return this.historyStore.query(id, limit);
  }
  // Packs this device's settled history once per session, a few minutes after start; it yields to every scan. A store
  // move holds every write, so a pass that meets one is not spent: it runs again in the new layout (Identity schedules it
  // after the switch; a pass that fails after the switch reschedules itself).
  schedulePacking() {
    if (this.packTimer || this.packStarted || this.disposed) return;
    this.packTimer = setTimeout(() => {
      this.packTimer = null;
      const layout = currentLayout();
      void this.packHistory().catch(error => {
        if (this.plugin.storeMoving || currentLayout() !== layout) {
          this.packStarted = false; this.packResult = null;
          if (!this.plugin.storeMoving) this.schedulePacking();
          return;
        }
        this.packResult = { error: error.message };
      });
    }, PACK_DELAY_MS);
    this.packTimer?.unref?.();
  }
  async packHistory({ now = Date.now() } = {}) {
    if (this.packStarted || this.disposed) return null;
    this.packStarted = true;
    const actor = this.actor, idle = async () => { while (this.running || this.flushing) await (this.running || this.flushing).catch(() => {}); this.assertActor(actor); };
    await idle();
    this.packResult = await this.historyStore.pack(actor, { now, check: idle, prepare: () => this.ensurePackFolder() });
    return this.packResult;
  }
  async ensurePackFolder() {
    await this.ensureFolder(place("historyPacks")); const path = `${place("historyPacks")}/README.md`;
    if (!await this.app.vault.adapter.exists(path)) await this.app.vault.create(path, `---\nadded: ${localDate()}\nupdated: ${localDate()}\nworkspace: agent\n---\n\n${packsReadme(currentLayout())}`);
  }
  validateRelations(id, values) {
    const task = target => this.get(target) || this.plugin.journal.get("task", target);
    const visited = new Set();
    const visit = target => {
      if (target === id) throw new Error("Task dependencies would form a cycle.");
      if (visited.has(target)) return; visited.add(target);
      const record = task(target); if (!record || Object.keys(record.conflicts).length) throw new Error("A dependency is missing or conflicted.");
      for (const parent of record.values.blockedBy || []) visit(parent);
    };
    for (const parent of values.blockedBy || []) visit(parent);
    const ancestors = new Set([id]); let parentId = this.get(id)?.source.managed === false && !this.get(id)?.source.documentTask ? "" : values.parentId || "";
    while (parentId) {
      if (ancestors.has(parentId)) throw new Error("Task parents would form a cycle."); ancestors.add(parentId);
      const parent = task(parentId);
      if (!parent || Object.keys(parent.conflicts || {}).length || ["mention", "request"].includes(parent.nativeKind)) throw new Error("Task parent is missing, conflicted, or not a formal task.");
      parentId = parent.source && !parent.source.managed && !parent.source.documentTask ? "" : parent.values.parentId || "";
    }
    // A link to a deleted decision is inert; it never blocks edits of the task. A packed decision is settled and
    // conflict-free (packing requires both), so the link stays valid while it waits in its pack.
    if (values.decisionId && !this.plugin.journal.purged?.has(`decision/${values.decisionId}`) && !this.plugin.journal.isCold?.("decision", values.decisionId)) {
      const decision = this.plugin.journal.get("decision", values.decisionId);
      if (!decision || Object.keys(decision.conflicts).length) throw new Error("The linked decision is missing or conflicted.");
    }
  }
  async memberTaskPath(login) {
    let folders;
    if (typeof this.plugin.extension?.ensureMemberFolders === "function") folders = await this.plugin.extension.ensureMemberFolders(login);
    else {
      // Only in-memory fixtures lack Identity's folder service. Never guess a live member's alias.
      if (this.app.vault.adapter.getBasePath?.()) throw new Error("Identity member folders are unavailable; reload Identity before creating tasks.");
      const memberFolder = `团队/成员与分工/${login} (@${login})`;
      folders = { memberFolder, tasksPath: `${memberFolder}/任务与待办.md` };
      await this.ensureFolder(memberFolder);
    }
    const path = folders?.tasksPath;
    if (!safePath(path) || !folders.memberFolder || !within(path, folders.memberFolder)) throw new Error("Identity returned an unsafe member task path.");
    this.plugin.validateNotePath(path); this.personalPaths.add(path);
    if (!this.allowedSource(path)) throw new Error("The member task note is explicitly excluded.");
    return path;
  }
  siblingTaskPath(path) {
    this.plugin.validateNotePath(path);
    if (!safePath(path) || !this.allowedSource(path)) throw new Error("The member task note is explicitly excluded.");
    return path;
  }
  parentLink(id) {
    const parent = id ? this.records.get(id) : null, legacy = !parent && id ? this.plugin.journal.get("task", id) : null;
    return parent ? { title: parent.values.title, path: parent.source.path, blockId: parent.source.blockId || "" } : legacy ? { title: legacy.values.title, path: "", blockId: "" } : undefined;
  }
  // Rendering context for a member task's readable meta line; an unindexed parent is looked up in the same note.
  taskContext(path, values) { return { path, parent: values.parentId ? this.parentLink(values.parentId) : null }; }
  // Orbit-managed Board data, not Agent prose: no origin or Agent provenance. Author: [] keeps creation attribution away.
  personalDocument(member) {
    const fm = { added: localDate(), updated: localDate(), Author: [], orbit_kind: "personal-tasks", orbit_owner: member, orbit_member: member };
    return `---\n${stringifyYaml(ordered(fm)).trimEnd()}\n---\n\n${MANAGED_NOTICE}\n\n# ${t("Tasks and todos")}\n`;
  }
  async ensurePersonalTasks(member) {
    const actor = this.actor; this.assertActor(actor);
    const path = await this.memberTaskPath(member);
    if (await this.app.vault.adapter.exists(path)) return path;
    this.assertActor(actor); this.plugin.validateNotePath(path);
    if (!this.allowedSource(path)) throw new Error("The member task note is explicitly excluded.");
    await this.app.vault.create(path, `${this.personalDocument(member)}\n${emptyRegion()}`);
    return path;
  }
  documentSnapshot(path, raw) {
    const fm = splitFrontmatter(raw, parseYaml).properties;
    return { values: { owner: documentOwner(fm), authors: documentAuthors(fm), permission: fm.orbit_permission || "team", editors: loginList(fm.orbit_editors) },
      assignees: loginList(fm.orbit_assignees), source: { path, documentHash: digest(raw), editorHash: digest(raw.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "")) } };
  }
  async verifyCandidate(record, actor) {
    const file = this.app.vault.getAbstractFileByPath(record.source.path);
    this.assertSourceEditor(record, file, actor);
    const raw = await this.app.vault.read(file);
    this.assertSourceEditor(record, file, actor);
    if (digest(raw) !== record.source.documentHash) throw new Error("Source document changed. Refresh before accepting it.");
  }
  createTask(values, id = newId(), options = {}) {
    const actor = this.actor;
    return this.enqueue(async () => {
      this.assertActor(actor); validateTaskPatch(values); values = clone(values); this.validateRelations(id, values);
      if (!values.title?.trim()) throw new Error("Task title is required.");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) throw new Error("Invalid task ID.");
      if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before creating tasks.");
      const source = options.sourceRecord;
      if (source) await this.verifyCandidate(source, actor);
      const tracked = source && this.list().find(record => record.source.managed && record.values.sourceId === source.id);
      if (tracked) return tracked;
      if (this.get(id) || this.plugin.journal.get("task", id)) throw new Error("Task already exists; nothing was overwritten.");
      // An accepted mention lives with the accepting assignee, otherwise the first assignee; an unassigned subtask stays in its parent's note.
      const assignees = loginList(values.assignees ?? values.assignee), member = source && assignees.includes(actor) ? actor : assignees[0] || actor;
      const parent = !source && !assignees.length && values.parentId ? this.get(values.parentId) : null, beside = Boolean(parent?.source.personal);
      const path = beside ? this.siblingTaskPath(parent.source.path) : await this.memberTaskPath(member); this.assertActor(actor);
      await this.ensureStore(); this.assertActor(actor);
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file && !(file instanceof TFile)) throw new Error("The member task path is not a Markdown file.");
      if (beside && !file) throw new Error("The parent task note disappeared; refresh before adding a subtask.");
      const raw = file ? await this.app.vault.read(file) : "", snapshot = this.documentSnapshot(path, raw);
      if (file) { this.assertSourceEditor(snapshot, file, actor); assertCanEdit(snapshot, actor); }
      const data = { version: 1, id, owner: actor, title: values.title.trim(), status: "todo", assignees, priority: "none", permission: "team", editors: [], parentId: "",
        labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: values.rank ?? -Date.now(), archived: false, ...values };
      delete data.assignee; delete data.description; data.assignees = assignees; data.title = values.title.trim();
      // A new task records when and by whom it was created (0.1.0); the default rank puts it first in Manual order.
      const now = new Date().toISOString();
      Object.assign(data, { createdAt: now, createdBy: actor, updatedAt: now, updatedBy: actor });
      if (source) {
        data.sourceId = source.id; data.sourceBlock = source.source.blockId || ""; data.note = source.source.path;
        if (source.source.headingLink && source.source.headingLink.length <= 1024) data.sourceHeading = source.source.headingLink; // Link target for the readable source link.
      }
      // A converted mention keeps a copy of its block (without Orbit's pin markers) after the dialog's description.
      const content = source ? [values.description, stripMarkers(source.source.text)].filter(text => text?.trim()).join("\n\n") : values.description || "";
      const intent = await this.audit({ action: source ? "accept-candidate-intent" : "create-task-intent", actor, taskId: id, path, after: data });
      if (source) await this.verifyCandidate(source, actor);
      const check = () => {
        this.assertActor(actor); this.plugin.validateNotePath(path);
        if (!this.allowedSource(path)) throw new Error("The member task note left the allowed scope.");
        if (this.get(id) || this.plugin.journal.get("task", id)) throw new Error("Task already exists; nothing was overwritten.");
        if (source) this.assertSourceEditor(source, this.app.vault.getAbstractFileByPath(source.source.path), actor);
        this.validateRelations(id, data); assertCanEdit({ values: data, assignees }, actor, values); options.beforeWrite?.();
      };
      const prepare = current => {
        const next = appendTask(current, data, content, this.taskContext(path, data));
        if (Buffer.byteLength(next, "utf8") > this.scope.maxFileBytes) throw new Error("Member task note exceeds 1 MiB; no text was written.");
        scanMarkdown(path, next, parseYaml, this.members()); // Validate identities and block limits before persisting.
        return next;
      };
      if (file) await this.app.vault.process(file, current => {
        this.assertSourceEditor(snapshot, file, actor); check();
        if (digest(current) !== snapshot.source.documentHash) throw new Error("Member task document changed; refresh before creating a task.");
        assertCanEdit(this.documentSnapshot(path, current), actor); return prepare(current);
      });
      else {
        check(); if (this.app.vault.getAbstractFileByPath(path)) throw new Error("Member task note appeared; retry without replacing it.");
        await this.app.vault.create(path, prepare(this.personalDocument(member)));
      }
      await this.audit({ action: source ? "accept-candidate-completed" : "create-task-completed", actor, taskId: id, intent, path });
      await this.scan(); return this.get(id);
    });
  }
  assertActor(actor) { this.assertWrite(); if (this.actor !== actor) throw new Error("Identity changed before the workspace write."); }
  assertSourceEditor(record, file = this.app.vault.getAbstractFileByPath(record.source.path), actor = this.actor) {
    this.assertActor(actor);
    if (!(file instanceof TFile) || file.path !== record.source.path || this.app.vault.getAbstractFileByPath(record.source.path) !== file || !this.allowedSource(file.path)) throw new Error("Source moved, was replaced, or left the watched scope. Refresh before writing.");
    this.plugin.validateNotePath(file.path);
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
      const view = leaf.view;
      if (view.file?.path === record.source.path && view.editor?.getValue) {
        const text = view.editor.getValue().replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
        if (digest(text) !== (record.source.editorHash || record.source.documentHash)) throw new Error("The source editor has unsaved or newer text. Save it and refresh before a board/API edit.");
      }
    }
  }
  async writeManaged(record, patch, action = "task-update", actor = this.actor, beforeWrite = () => {}) {
    this.assertWrite(); validateTaskPatch(patch); patch = clone(patch); this.assertSourceEditor(record);
    const writer = this.actor; assertCanEdit(record, writer, patch);
    if (patch.status === "done" && record.source.checkStatus !== "done" && primaryText(record).includes("🔁")) throw new Error("Recurring task notes cannot be completed through Board or Bases. Use an inline Tasks task for recurrence; Orbit does not clone task-note identities.");
    const file = this.app.vault.getAbstractFileByPath(record.source.path);
    if (!(file instanceof TFile) || !this.allowedSource(file.path)) throw new Error("Task source is missing or excluded.");
    const intent = await this.audit({ action: `${action}-intent`, actor, taskId: record.id, before: record.values, patch, path: file.path });
    await this.app.vault.process(file, raw => {
      this.assertSourceEditor(record, file, writer); beforeWrite();
      if (digest(raw) !== record.source.documentHash) throw new Error("Task note changed; refresh before writing.");
      const live = scanMarkdown(file.path, raw, parseYaml, this.members()).find(item => item.id === record.id);
      if (!live?.source.managed) throw new Error("Task identity changed.");
      assertCanEdit(live, writer, patch); this.validateRelations(record.id, { ...live.values, ...patch });
      if (live.source.personal) {
        assertCanEdit(this.documentSnapshot(file.path, raw), writer);
        // Any write of the task also stores the current paths of documents that moved since (the patch's own win).
        // A write that changes the task also records when and by whom it last changed (0.1.0); a write that changes
        // nothing leaves the note byte for byte, so repeated updates stay deterministic and never churn the file.
        const base = { ...(this.staleRelations(live.values, this.metaHints(live.source.text, file.path)) || {}), ...patch };
        let next = updatePersonalTask(raw, record.id, base, this.taskContext(file.path, { ...live.values, ...base }));
        if (next !== raw) {
          const write = { ...base, updatedAt: new Date().toISOString(), updatedBy: writer };
          next = updatePersonalTask(raw, record.id, write, this.taskContext(file.path, { ...live.values, ...write }));
        }
        if (Buffer.byteLength(next, "utf8") > this.scope.maxFileBytes) throw new Error("Member task note exceeds 1 MiB.");
        scanMarkdown(file.path, next, parseYaml, this.members()); return next;
      }
      const changes = {};
      for (const [key, field] of Object.entries(MAP)) if (patch[key] !== undefined) changes[field] = patch[key];
      if (patch.note === undefined && this.staleRelations({ note: live.values.note })?.note) changes.orbit_related_note = this.follow(live.values.note);
      if (patch.assignees !== undefined || patch.assignee !== undefined) changes.orbit_assignees = loginList(patch.assignees ?? patch.assignee);
      const blockPatch = {};
      if (patch.status !== undefined) blockPatch.status = patch.status;
      if (patch.title !== undefined) blockPatch.title = patch.title;
      const updated = Object.keys(blockPatch).length ? patchBlock(raw, record, blockPatch, false, this.members()) : raw;
      return patchProperties(updated, changes);
    });
    await this.audit({ action: `${action}-completed`, actor, taskId: record.id, intent, path: file.path });
  }
  async updateTask(id, patch, options = {}) {
    this.assertWrite(); validateTaskPatch(patch); patch = clone(patch); const actor = this.actor;
    options.beforeWrite?.();
    const record = this.get(id); if (!record) throw new Error("Native task not found; refresh the watched folders.");
    if (patch.links !== undefined && !record.source.personal) throw new Error("Only tasks in member task notes can link several documents.");
    if (patch.mentions !== undefined && !record.source.personal) throw new Error("Only tasks in member task notes can link mentions.");
    if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before source edits.");
    this.assertSourceEditor(record); assertCanEdit(record, actor, patch);
    if (options.expectedHeads && JSON.stringify(options.expectedHeads) !== JSON.stringify(record.heads)) throw new Error("Task changed after display; review before saving.");
    this.validateRelations(id, { ...record.values, ...patch });
    if (record.source.documentTask) {
      if (patch.note !== undefined && patch.note !== record.source.path) throw new Error("Document task source paths cannot be changed by a task patch.");
      const properties = { ...patch }; delete properties.note;
      await this.updateDocument(record.source.path, properties, record.source.documentHash, options);
    } else if (record.source.managed) await this.writeManaged(record, patch, "task-update", actor, options.beforeWrite);
    else {
      if (!options.nativeToggle && patch.status && (patch.status === "done") !== (record.values.status === "done")) {
        if (!["todo", "done"].includes(patch.status)) throw new Error("Reopen this inline task with its checkbox before selecting another workflow status.");
        const changed = Object.keys(patch).filter(key => JSON.stringify(patch[key]) !== JSON.stringify(record.values[key]));
        if (changed.length > 1) throw new Error("Save the other edits first, then complete this inline task separately so Tasks recurrence stays intact.");
        return this.toggleTask(id, options.expectedHeads || record.heads, options);
      }
      if (patch.note !== undefined && patch.note !== record.source.path) throw new Error("Inline task source paths cannot be changed by a task patch.");
      const changed = Object.keys(patch).filter(key => JSON.stringify(patch[key]) !== JSON.stringify(record.values[key]));
      if (changed.some(key => !["title", "status", "assignee", "assignees", "note"].includes(key))) throw new Error("Inline tasks support title, status and people. Use a task note for advanced properties.");
      const file = this.app.vault.getAbstractFileByPath(record.source.path);
      if (!(file instanceof TFile) || !this.allowedSource(file.path)) throw new Error("Source is outside the watched scope or missing.");
      const intent = await this.audit({ action: "source-edit-intent", actor, taskId: id, before: record.values, patch, path: file.path });
      await this.app.vault.process(file, raw => {
        this.assertSourceEditor(record, file, actor); options.beforeWrite?.();
        if (digest(raw) !== record.source.documentHash) throw new Error("Source document changed. Refresh before editing.");
        const live = scanMarkdown(file.path, raw, parseYaml, this.members()).find(item => item.id === id);
        assertCanEdit(live, actor, patch); this.validateRelations(id, { ...live.values, ...patch });
        return patchBlock(raw, record, patch, false, this.members());
      });
      await this.audit({ action: "source-edit-completed", actor, taskId: id, intent, path: file.path });
    }
    await this.scan(); return this.get(id);
  }
  async toggleTask(id, expectedHeads, options = {}) {
    const actor = this.actor; options.beforeWrite?.();
    const record = this.get(id); if (!record) throw new Error("Refresh the source task first.");
    if (!Array.isArray(expectedHeads) || JSON.stringify(record.heads) !== JSON.stringify(expectedHeads)) throw new Error("Query the task, then provide current expectedHeads before toggling.");
    if (record.source.checkbox === null && !record.source.documentTask) throw new Error("Accept this candidate as a task first.");
    const status = record.values.status === "done" ? "todo" : "done";
    if (record.source.managed || record.source.documentTask) return this.updateTask(id, { status }, { ...options, expectedHeads });
    this.assertWrite(); this.assertSourceEditor(record); assertCanEdit(record, actor, { status });
    if (this.diagnostics.length || JSON.stringify(record.heads) !== JSON.stringify(expectedHeads)) throw new Error("Source changed or has diagnostics; refresh before toggling.");
    const tasks = this.app.plugins?.plugins?.["obsidian-tasks-plugin"]?.apiV1;
    if (typeof tasks?.executeToggleTaskDoneCommand !== "function") {
      if (primaryText(record).includes("🔁")) throw new Error("Enable Tasks 7.2+ or toggle this recurring task in its source; Orbit will not approximate recurrence.");
      return this.updateTask(id, { status }, { ...options, expectedHeads, nativeToggle: true });
    }
    const file = this.app.vault.getAbstractFileByPath(record.source.path);
    if (!(file instanceof TFile) || !this.allowedSource(file.path)) throw new Error("Source left the watched scope.");
    const intent = await this.audit({ action: "tasks-api-toggle-intent", actor, taskId: id, before: record.values, path: file.path });
    await this.app.vault.process(file, raw => {
      this.assertSourceEditor(record, file, actor); options.beforeWrite?.();
      if (this.app.plugins?.plugins?.["obsidian-tasks-plugin"]?.apiV1 !== tasks) throw new Error("Tasks provider changed; retry after refreshing.");
      const lines = raw.split(/\r?\n/); const actual = lines.slice(record.source.line, record.source.endLine + 1).join("\n");
      if (digest(raw) !== record.source.documentHash || actual !== record.source.text) throw new Error("Source changed before Tasks API toggle.");
      assertCanEdit(scanMarkdown(file.path, raw, parseYaml, this.members()).find(item => item.id === id), actor, { status });
      const stable = patchBlock(raw, record, {}, false, this.members()); const stableLines = stable.split(/\r?\n/);
      let result = tasks.executeToggleTaskDoneCommand(stableLines[record.source.line], file.path);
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
    await this.audit({ action: "tasks-api-toggle-completed", actor, taskId: id, intent, path: file.path });
    await this.scan(); return this.get(id);
  }
  async pinTask(id, { expectedHeads } = {}) {
    const actor = this.actor; this.assertWrite(); if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before linking source tasks.");
    const record = this.get(id); if (!record) throw new Error("Task is no longer indexed.");
    if (expectedHeads && JSON.stringify(record.heads) !== JSON.stringify(expectedHeads)) throw new Error("Source changed before pinning. Review the current revision.");
    if (record.source.stable) return record;
    this.assertWrite(); this.assertSourceEditor(record); assertCanEdit(record, actor);
    const file = this.app.vault.getAbstractFileByPath(record.source.path);
    if (!(file instanceof TFile) || !this.allowedSource(file.path) || this.diagnostics.length) throw new Error("Source cannot be pinned safely.");
    const intent = await this.audit({ action: "pin-source-intent", actor, taskId: id, path: file.path });
    let pinnedHash;
    await this.app.vault.process(file, raw => {
      this.assertSourceEditor(record, file, actor);
      if (digest(raw) !== record.source.documentHash) throw new Error("Source document changed. Refresh before linking.");
      assertCanEdit(scanMarkdown(file.path, raw, parseYaml, this.members()).find(item => item.id === id), actor);
      const next = record.source.structure === "document" ? patchProperties(raw, { orbit_document_id: record.id }) : patchBlock(raw, record, {}, false, this.members());
      pinnedHash = digest(next); return next;
    });
    await this.audit({ action: "pin-source-completed", actor, taskId: id, intent, path: file.path });
    await this.scan();
    const pinned = this.get(id);
    if (!pinned || pinned.source.documentHash !== pinnedHash) throw new Error("Source changed after pinning. Review it before linking.");
    return pinned;
  }
  // Links a mention or request to an existing member task instead of converting it (task.link), or unlinks it
  // (task.unlink; also when the mention itself is gone). The task keeps the candidate IDs in `mentions`, in order;
  // a converted mention keeps its single `sourceId`. A mention links to one task: a converted or already linked one
  // is refused. `expectedHeads` are the task's. Returns the task.
  async linkMention(id, taskId, expectedHeads, link = true) {
    this.assertWrite();
    if (typeof id !== "string" || !id || typeof taskId !== "string" || !taskId) throw new Error("Provide the mention id and the taskId.");
    if (!Array.isArray(expectedHeads)) throw new Error("Query the task, then provide expectedHeads for a guarded update.");
    const task = this.get(taskId);
    if (!task || ["mention", "request"].includes(task.nativeKind)) throw new Error("Native task not found; refresh the watched folders.");
    if (!task.source.personal) throw new Error("Only tasks in member task notes can link mentions.");
    const current = Array.isArray(task.values.mentions) ? task.values.mentions : [];
    if (!link) {
      if (!current.includes(id)) return task;
      return this.updateTask(taskId, { mentions: current.filter(item => item !== id) }, { expectedHeads });
    }
    const mention = this.get(id);
    if (!mention || !["mention", "request"].includes(mention.nativeKind)) throw new Error("Select a mention or decision-request candidate.");
    if (current.includes(id)) return task;
    const holder = this.list().find(item => item.source.managed && item.id !== taskId && (item.values.sourceId === id || (item.values.mentions || []).includes(id)));
    if (holder) throw new Error(holder.values.sourceId === id ? "This mention was converted to a task already." : "This mention is linked to another task already. Unlink it there first.");
    return this.updateTask(taskId, { mentions: [...current, id] }, { expectedHeads });
  }
  // Accepts a mention or request as a member task. `values` (the conversion dialog's choices) may set PROMOTE_FIELDS;
  // the source link and the stable task ID stay. An unpinned source is pinned first, so later edits of the mention
  // text keep this candidate ID (the task's sourceId). A source that cannot be pinned still converts; the reason is
  // pushed to `notes` for the caller.
  async promote(id, values, { notes } = {}) {
    values ??= {};
    if (typeof values !== "object" || Array.isArray(values) || Object.keys(values).some(key => !PROMOTE_FIELDS.includes(key))) throw new Error("Unsupported conversion field.");
    this.assertWrite(); let record = this.get(id);
    const tracked = () => this.list().find(item => item.source.managed && item.values.sourceId === id);
    if (tracked()) return tracked();
    if (!record || !["mention", "request"].includes(record.nativeKind)) throw new Error("Select a mention or decision-request candidate.");
    if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before accepting a candidate.");
    if (!record.source.stable) {
      try { record = await this.pinTask(id, { expectedHeads: record.heads }); }
      catch (error) { notes?.push?.(error instanceof Error ? error.message : String(error)); record = this.get(id) || record; }
      if (tracked()) return tracked();
    }
    return this.createTask({ title: record.values.title, assignees: record.assignees, priority: record.values.priority, status: "todo", note: record.source.path, ...clone(values) },
      stableId(`accepted\0${record.source.path}\0${record.id}`), { sourceRecord: record });
  }
  // Every journal refresh (local post, edit or deletion, or a synced arrival) re-projects only tasks whose comments or
  // member note changed. One failing task never blocks the others; it retries on the next refresh, without toasts.
  async syncDiscussionProjections() {
    if (this.syncingDiscussions) return this.syncingDiscussions;
    this.syncingDiscussions = (async () => {
      const actor = this.actor, byTask = new Map();
      for (const record of this.plugin.journal.list("comment")) if (record.values.taskId) {
        if (!byTask.has(record.values.taskId)) byTask.set(record.values.taskId, []);
        byTask.get(record.values.taskId).push([record.id, record.heads]);
      }
      const notes = [...this.records.values()].filter(record => record.source?.personal).map(record => [record.id, record.source.documentHash]);
      const signature = JSON.stringify([actor, [...byTask], notes]);
      if (signature === this.discussionSignature) return;
      this.projectedComments ||= new Map(); let complete = true;
      for (const [id, heads] of byTask) {
        const task = this.records.get(id);
        if (!task?.source.personal || !canEdit(task, actor, { admin: false })) continue;
        if (this.projectedComments.get(id) === JSON.stringify([actor, heads, task.source.documentHash])) continue;
        try { const after = await this.syncTaskComments(id); this.projectedComments.set(id, JSON.stringify([actor, heads, after?.source?.documentHash || ""])); }
        catch { complete = false; }
      }
      if (complete) this.discussionSignature = signature;
    })().finally(() => { this.syncingDiscussions = null; });
    return this.syncingDiscussions;
  }
  syncTaskComments(taskId) {
    const actor = this.actor;
    return this.enqueue(async () => { for (let attempt = 0; ; attempt++) {
      this.assertActor(actor);
      const record = this.get(taskId) || this.plugin.journal.get("task", taskId);
      if (!record) throw new Error("Task is no longer indexed.");
      if (!record.source?.personal) return record; // Legacy/inline comments stay in the journal; never rewrite their source.
      if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before projecting comments.");
      const file = this.app.vault.getAbstractFileByPath(record.source.path);
      // A synced edit can land before the debounced scan; refresh the index once instead of failing a fresh post.
      if (!attempt && file instanceof TFile && this.allowedSource(file.path) && digest(await this.app.vault.read(file)) !== record.source.documentHash) { await this.scan(); continue; }
      this.assertSourceEditor(record, file, actor); assertCanEdit(record, actor);
      const raw = await this.app.vault.read(file);
      if (digest(raw) !== record.source.documentHash) throw new Error("Task document changed; refresh before projecting comments.");
      if (syncComments(raw, taskId, this.plugin.journal.list("comment")) === raw) return record;
      await this.app.vault.process(file, current => {
        this.assertSourceEditor(record, file, actor);
        if (digest(current) !== record.source.documentHash) throw new Error("Task document changed; refresh before projecting comments.");
        const live = scanMarkdown(file.path, current, parseYaml, this.members()).find(item => item.id === taskId);
        assertCanEdit(live, actor); assertCanEdit(this.documentSnapshot(file.path, current), actor);
        const next = syncComments(current, taskId, this.plugin.journal.list("comment"));
        if (Buffer.byteLength(next, "utf8") > this.scope.maxFileBytes) throw new Error("Member task note exceeds 1 MiB.");
        scanMarkdown(file.path, next, parseYaml, this.members()); return next;
      });
      await this.scan(); return this.get(taskId);
    } });
  }
  // Repairs, silently, what this member's own task file stores about other documents and tasks: task JSON `links`/`note`
  // that point where a document no longer is move to its current path (only an existing one), and a meta line that
  // names a renamed parent shows the new title. It runs after a rename on this device, when moves arrive
  // (orbit-moves:changed), after the first scan and when a parent's title changes. Other members' files are left to
  // their own devices (and to the next Board write of a task, which stores current paths too), so no two devices edit
  // one task line at once. One write per run, no audit records (item histories show moves from moves.history, and the
  // observation compares followed paths). A file that changed or is open with unsaved text waits for the next run.
  scheduleRepair() {
    if (this.disposed) return;
    clearTimeout(this.repairTimer);
    this.repairTimer = setTimeout(() => { this.repairTimer = null; void this.repairRelations().catch(() => {}); }, REPAIR_DELAY_MS);
    this.repairTimer?.unref?.();
  }
  // Whether one task of a member file needs the repair: its stored paths moved, or its parent was renamed.
  needsRepair(data, text, path, title) { return Boolean(this.staleRelations(data, this.metaHints(text, path))) || staleParentLabel(text, title); }
  async repairRelations() {
    const actor = this.actor;
    if (this.disposed || !validLogin(actor)) return;
    await this.scan();
    return this.enqueue(async () => {
      try { this.assertActor(actor); } catch { return; }
      if (this.diagnostics.length) return;
      const files = new Map(), title = id => this.records.get(id)?.values.title;
      for (const record of this.records.values()) {
        if (!record.source?.personal || this.documents.get(record.source.path)?.values.owner !== actor || !canEdit(record, actor, { admin: false })) continue;
        if (!this.needsRepair(record.values, record.source.text, record.source.path, title(record.values.parentId))) continue;
        if (!files.has(record.source.path)) files.set(record.source.path, []);
        files.get(record.source.path).push(record.id);
      }
      let wrote = false;
      for (const [path, ids] of files) {
        const record = this.records.get(ids[0]);
        try {
          const file = this.app.vault.getAbstractFileByPath(path);
          this.assertSourceEditor(record, file, actor);
          await this.app.vault.process(file, raw => {
            this.assertSourceEditor(record, file, actor);
            if (digest(raw) !== record.source.documentHash) throw new Error("Member task note changed; the next run repairs it.");
            assertCanEdit(this.documentSnapshot(path, raw), actor);
            let next = raw;
            for (const id of ids) {
              const task = parsePersonalTasks(next)?.tasks.find(item => item.data.id === id);
              if (!task || !this.needsRepair(task.data, task.text, path, title(task.data.parentId))) continue;
              const patch = this.staleRelations(task.data, this.metaHints(task.text, path)) || {};
              next = updatePersonalTask(next, id, patch, this.taskContext(path, { ...task.data, ...patch }));
            }
            if (Buffer.byteLength(next, "utf8") > this.scope.maxFileBytes) throw new Error("Member task note exceeds 1 MiB.");
            scanMarkdown(path, next, parseYaml, this.members());
            wrote ||= next !== raw;
            return next;
          });
        } catch { /* Board shows the current paths meanwhile; the task's next write stores them. */ }
      }
      if (wrote) await this.scan();
    });
  }
  async openSource(id) {
    const record = this.get(id); if (!record) throw new Error("Source is unavailable.");
    const file = this.app.vault.getAbstractFileByPath(record.source.path);
    if (!(file instanceof TFile) || !this.allowedSource(file.path)) throw new Error("Source is outside the watched scope.");
    await this.app.workspace.getLeaf(false).openFile(file, { eState: { line: record.source.line } });
  }
  async createDocument(path, content = "") {
    this.assertWrite(); const actor = this.actor; this.plugin.validateNotePath(path);
    if (typeof content !== "string" || content.length > 1048576) throw new Error("Document content is too large.");
    if (await this.app.vault.adapter.exists(path)) throw new Error("Document exists; nothing was overwritten.");
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (parent && !await this.app.vault.adapter.exists(parent)) throw new Error("Create the approved destination folder first.");
    const parsed = splitFrontmatter(content, parseYaml); const fm = parsed.properties;
    // The operator is not necessarily the author of Agent/API prose.
    // Explicit Author: [] is authoritative; never replace it with the local actor.
    const legacyOwner = documentOwner(fm);
    fm.Author = Object.prototype.hasOwnProperty.call(fm, "Author") || Object.prototype.hasOwnProperty.call(fm, "orbit_author") ? canonicalAuthors(fm) : [];
    if (legacyOwner && !Object.prototype.hasOwnProperty.call(fm, "orbit_owner")) fm.orbit_owner = legacyOwner;
    delete fm.orbit_author;
    if (!fm.added) fm.added = localDate();
    if (!fm.updated) fm.updated = fm.added;
    if (!fm.origin) fm.origin = "agent";
    this.assertActor(actor); this.plugin.validateNotePath(path);
    const file = await this.app.vault.create(path, `---\n${stringifyYaml(ordered(fm)).trimEnd()}\n---\n${parsed.body}`);
    await this.audit({ action: "create-document", actor, path }); return { path: file.path, authors: fm.Author };
  }
  async updateDocument(path, patch, expectedHash, options = {}) {
    this.assertWrite(); const actor = this.actor;
    if (!patch || typeof patch !== "object" || Array.isArray(patch) || !Object.keys(patch).length || Object.keys(patch).some(key => ![...Object.keys(MAP).filter(key => key !== "note"), "assignee", "assignees"].includes(key))) throw new Error("Unsupported document task field.");
    validateTaskPatch(patch); patch = clone(patch);
    if (typeof expectedHash !== "string" || !/^[0-9a-f]{64}$/.test(expectedHash)) throw new Error("Provide the current full document hash before editing properties.");
    this.plugin.validateNotePath(path);
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || !this.allowedSource(path)) throw new Error("Document is missing or outside the allowed scope.");
    if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before editing document properties.");
    const raw = await this.app.vault.read(file), snapshot = this.documentSnapshot(path, raw);
    if (snapshot.source.documentHash !== expectedHash) throw new Error("Document changed; refresh before editing properties.");
    const checkAuthor = current => {
      const fm = splitFrontmatter(current, parseYaml).properties;
      const record = this.documentSnapshot(path, current);
      assertCanEdit(record, actor, patch);
      if (fm.orbit_kind !== "document-task" && Object.keys(patch).some(key => !["priority", "permission", "editors", "assignee", "assignees", "decisionId"].includes(key))) throw new Error("Mark the source as orbit_kind: document-task before editing its execution properties.");
      const task = scanMarkdown(path, current, parseYaml, this.members()).find(item => item.source.structure === "document");
      if (task) this.validateRelations(task.id, { ...task.values, ...patch });
      else if (patch.decisionId) this.validateRelations(stableId(path), patch);
    };
    this.assertSourceEditor(snapshot, file, actor); checkAuthor(raw);
    const intent = await this.audit({ action: "document-properties-intent", actor, path, patch });
    let resultHash;
    await this.app.vault.process(file, current => {
      this.assertSourceEditor(snapshot, file, actor); options.beforeWrite?.();
      if (digest(current) !== expectedHash) throw new Error("Document changed; refresh before editing properties.");
      checkAuthor(current);
      const fm = splitFrontmatter(current, parseYaml).properties;
      const changes = Object.fromEntries(Object.entries(patch).filter(([key]) => MAP[key]).map(([key, value]) => [MAP[key], value]));
      if (patch.assignees !== undefined || patch.assignee !== undefined) changes.orbit_assignees = loginList(patch.assignees ?? patch.assignee);
      const task = scanMarkdown(path, current, parseYaml, this.members()).find(item => item.source.structure === "document");
      if (task && !task.source.stable) changes.orbit_document_id = task.id;
      changes.updated = localDate();
      // A workflow operation identifies its audit actor, not a prose contributor.
      // Keep Author (including explicit []) unchanged; document.author is deliberate.
      const next = patchProperties(current, changes);
      scanMarkdown(path, next, parseYaml, this.members());
      resultHash = digest(next); return next;
    });
    await this.audit({ action: "document-properties-completed", actor, path, intent });
    await this.scan(); return { path, documentHash: resultHash };
  }
  async exportCanvas(ids, { title = "Orbit tasks" } = {}) {
    this.assertWrite(); const actor = this.actor;
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_CANVAS_ITEMS || new Set(ids).size !== ids.length || ids.some(id => typeof id !== "string")) throw new Error("Provide 1–200 unique task/candidate IDs for Canvas export.");
    await this.scan(); this.assertWrite();
    if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before Canvas export.");
    const records = ids.map(id => this.get(id) || this.plugin.journal.get("task", id));
    const check = () => {
      this.assertWrite(); if (this.actor !== actor) throw new Error("Identity changed before Canvas export.");
      for (const record of records) {
        if (!record || Object.keys(record.conflicts || {}).length) throw new Error("An exported task disappeared or needs conflict resolution.");
        if (record.source) this.assertSourceEditor(record);
      }
    };
    check(); const data = canvasData(records, { title, actor });
    await this.ensureStore();
    const path = `${place("canvases")}/${newId()}.canvas`;
    this.plugin.validateNotePath(`${place("canvases")}/probe.md`);
    assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), path); check();
    const file = await this.app.vault.create(path, `${JSON.stringify(data, null, 2)}\n`);
    try { await this.audit({ action: "canvas-created", actor, path, taskIds: ids }); }
    catch (error) { throw new Error(`Canvas ${path} was created, but history logging failed: ${error.message}. Do not retry without checking the existing file.`); }
    return { path: file.path, count: records.length, snapshot: true };
  }
  dispose() {
    this.disposed = true; clearTimeout(this.timer); clearTimeout(this.packTimer); clearTimeout(this.repairTimer);
    void this.flushHistory({ final: true }).catch(() => {}); // Started, never awaited: unload does not wait for it.
    void this.historyStore.dispose?.().catch?.(() => {});
  }
}
module.exports = { WorkspaceService, BASE, MAP, localDate, validateTaskPatch };
