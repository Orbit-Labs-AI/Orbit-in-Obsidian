"use strict";
const { parseYaml, stringifyYaml, TFile } = require("obsidian");
const { newId } = require("../orbit-core/runtime/ids");
const { validLogin } = require("../orbit-core/runtime/login");
const { safeNotePath } = require("../orbit-core/storage/vault-paths");
const { STATUSES, PRIORITIES, LEGACY_ROOT, eventPath } = require("../orbit-core/collab/core-constants");
const { place, storeRoot, currentLayout, recordAt, inStore } = require("./store-layout");
const { agentFolderOf } = require("./vault-paths");
const { storeReadme, packsReadme, readmeFolders } = require("./store-pages");
const { DEFAULT_SCOPE, digest, stableId, safePath, archivedPath, hiddenPath, assertPhysicalPath, within, inScope, validateScope, loginList, ownerLogin, splitFrontmatter, scanMarkdown, patchBlock, linkChildren } = require("./markdown");
const { canvasData, MAX_CANVAS_ITEMS } = require("./canvas");
const { assertCanEdit, canEdit } = require("./permissions");
const { appendTask, updatePersonalTask, parsePersonalTasks, staleParentLabel, syncComments, emptyRegion, MANAGED_NOTICE, isPersonalTaskPath, isLiveTaskPath, isRolledTaskPath, rolledTaskPath, rolledTitle, removeBlocks, insertBlocks } = require("./personal-tasks");
const { t } = require("../orbit-core/runtime/i18n");
const { canonicalAuthors, documentAuthors, documentOwner } = require("./document-metadata");
const { HistoryStore, observedItem, involved, stable, changedPair, sameChange } = require("./history-store");
const { ordered, ORDER, KINDS, LEGACY_KEYS, kindOf, serialize, plan } = require("./properties");
const { parse: parseLayout, serialize: serializeLayout, fold: foldLayout, merge: mergeLayout, node: layoutNode, fileName, fileOwner, MAX_NODES } = require("./board-layout");
const { deviceIdOf } = require("./account-state");
const { relatedTo, convertedMentions, assignedDocuments } = require("./relevance");
const { compactHistory } = require("./history-compact");
const { refusal, REASONS } = require("./task-graph");
// A key's place in the canonical property order (properties.js); keys it does not list come after the listed ones.
const ORDER_RANK = new Map(ORDER.map((key, index) => [key, index]));
const propertyRank = key => { const index = ORDER_RANK.get(key); return index === undefined ? ORDER.length : index; };
const clone = value => JSON.parse(JSON.stringify(value));

function cloneField(val) {
  if (val === null || typeof val !== "object") return val;
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      if (val[i] !== null && typeof val[i] === "object") return clone(val);
    }
    return val.slice();
  }
  return clone(val);
}

function clonePlainObject(obj) {
  if (!obj || typeof obj !== "object") return obj;
  const out = {};
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i], v = obj[k];
    if (v !== undefined) out[k] = cloneField(v);
  }
  return out;
}

function cloneRecord(record) {
  if (!record || typeof record !== "object") return clone(record);
  const out = {};
  const keys = Object.keys(record);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i], v = record[k];
    if (v === undefined) continue;
    if (v === null || typeof v !== "object") out[k] = v;
    else if (k === "values" || k === "source") out[k] = clonePlainObject(v);
    else if (k === "progress") out[k] = { done: v.done, total: v.total };
    else if (k === "conflicts") out[k] = Object.keys(v).length ? clone(v) : {};
    else out[k] = cloneField(v);
  }
  return out;
}
// Batched scan concurrency and baseline write debounce.
const SCAN_BATCH = 24, BASELINE_DELAY_MS = 1000;
// History flushes run 60 s after the latest scan that changed what is pending, at most 10 minutes after the first such
// scan; packing runs once per session, a few minutes after start.
const FLUSH_DELAY_MS = 60000, FLUSH_MAX_MS = 600000, PACK_DELAY_MS = 180000;
// Stored relation paths are repaired this long after a rename on this device, once Obsidian has rewritten the links in
// other notes (member task files included), or after a task's title changed (its subtasks' meta lines name it).
const REPAIR_DELAY_MS = 2500;
// Rollover of member task files (tidyTaskFiles): a pass at most once a day, when the live file is larger than 256 KiB
// or holds closed tasks untouched for 90 days; it moves closed subtrees untouched for 30 days, with Orbit Sync paused
// for at most two minutes.
// Whiteboard position files: one over this size is not read, and a vault event in their folder is folded this much later.
const BOARD_FILE_BYTES = 4194304, BOARD_EVENT_MS = 300;
const DAY_MS = 86400000, ROLL_EVERY_MS = DAY_MS, ROLL_BYTES = 262144, ROLL_STALE_MS = 90 * DAY_MS, ROLL_AGE_MS = 30 * DAY_MS, ROLL_PAUSE_MS = 120000, ROLL_RETRY_MS = 600000;
const OBSERVED = "Observed source state, not proof that the observing member authored external changes.";
const primaryText = record => record.source.text.split("\n")[(record.source.primaryLine ?? record.source.line) - record.source.line] || "";
const MAP = { note: "orbit_related_note", title: "orbit_title", description: "orbit_description", status: "orbit_status", priority: "orbit_priority", labels: "orbit_labels", project: "orbit_project", cycle: "orbit_cycle", due: "orbit_due", decisionId: "orbit_decision", blockedBy: "orbit_blocked_by", rank: "orbit_rank", archived: "orbit_archived", parentId: "orbit_parent_id", permission: "orbit_permission", editors: "orbit_editors", related: "orbit_related" };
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
const TASK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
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
  // Related tasks (0.1.0-dev.5; member task blocks, task notes and document tasks): up to 100 distinct task IDs.
  if (patch.related !== undefined && (!Array.isArray(patch.related) || patch.related.length > 100 || patch.related.some(id => typeof id !== "string" || !TASK_ID.test(id)) || new Set(patch.related).size !== patch.related.length)) throw new Error("Relate up to 100 distinct tasks.");
  for (const key of ["labels", "blockedBy"]) if (patch[key] !== undefined && (!Array.isArray(patch[key]) || patch[key].length > 100 || patch[key].some(v => typeof v !== "string" || v.length > 100))) throw new Error(`Invalid ${key}.`);
  if (patch.note && !safePath(patch.note)) throw new Error("Use a safe Markdown related-note path.");
  if (patch.due && (!/^\d{4}-\d\d-\d\d$/.test(patch.due) || Number.isNaN(Date.parse(patch.due)) || new Date(patch.due).toISOString().slice(0, 10) !== patch.due)) throw new Error("Use a valid YYYY-MM-DD due date.");
}
// The lines of one property in canonical form (properties.js serialize); a nested value, which that form does not
// hold, is written as the host writes YAML.
function propertyLines(key, value) {
  try { return serialize({ [key]: value }).split("\n").slice(1, -2); }
  catch { return stringifyYaml({ [key]: value }).trimEnd().split(/\r?\n/); }
}
// Changes properties of a note's front matter. The result is the canonical form (properties.js: what Obsidian's own
// writer emits, the keys in canonical order) wherever the canonical writer can read the block: `plan` applies the
// standard keys and writes the whole block, after the keys outside the model were set line by line. A block it refuses
// (a comment, a duplicate, a flow mapping, a line it cannot read) is edited line by line as before, touching only the
// changed keys. `options` ({ path, section, location }) tell the writer the note's kind. Every path checks the result
// with the host's parser before it returns: the changed keys hold the new values and no other value changed.
function patchProperties(raw, changes, options = {}) {
  const parsed = splitFrontmatter(raw, parseYaml), eol = raw.includes("\r\n") ? "\r\n" : "\n";
  if (!parsed.prefix) {
    try { return `${serialize(changes).replace(/\n/g, eol)}${raw}`; }
    catch { return `---${eol}${stringifyYaml(changes).trimEnd().replace(/\r?\n/g, eol)}${eol}---${eol}${raw}`; }
  }
  const match = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---/.exec(parsed.prefix);
  if (!match[1].trim().startsWith("{")) {
    const planned = planProperties(raw, parsed, match, changes, eol, options);
    if (planned !== null) return planned;
  }
  return editProperties(parsed, match, changes, eol);
}
function planProperties(raw, parsed, match, changes, eol, { path = "", section = null, location = null } = {}) {
  try {
    const standard = {}, other = {};
    for (const [key, value] of Object.entries(changes)) (ORDER.includes(key) ? standard : other)[key] = value;
    const text = Object.keys(other).length ? editProperties(parsed, match, other, eol) : raw;
    const result = plan(text, { path, section, location, patch: standard });
    if (result.refused) return null;
    // Keys that the writer folded or normalized (legacy names, value forms) may differ; every other key must not.
    const after = splitFrontmatter(result.text, parseYaml).properties, touched = new Set(result.changes.filter(change => change.key && !["format", "patch"].includes(change.what)).map(change => change.key));
    for (const key of new Set([...Object.keys(parsed.properties), ...Object.keys(after), ...Object.keys(changes)])) {
      const wanted = Object.prototype.hasOwnProperty.call(changes, key) ? changes[key] : parsed.properties[key];
      if (JSON.stringify(after[key]) !== JSON.stringify(wanted) && (Object.prototype.hasOwnProperty.call(changes, key) || !touched.has(key))) return null;
    }
    return result.text;
  } catch { return null; }
}
function editProperties(parsed, match, changes, eol) {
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
      const replacement = propertyLines(key, value);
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
    this.scopeError = ""; this.scopeLoaded = false; this.diagnostics = []; this.running = null; this.pending = false; this.disposed = false; this.persisted = null; this.queue = Promise.resolve(); this.editQueue = new Map(); this.personalPaths = new Set();
    this.queryCache = null; this.lastCleanScan = null; this.rosterMemo = null;
    // Record IDs seen moving into an archive (kept in this observer's index) and old paths of moves seen this session.
    this.archivedIds = new Set(); this.archivedMoves = new Set(); this.movedPaths = null;
    // Record IDs of pages deleted on the shared branch (also in archivedIds, which hides their threads).
    this.deletedIds = new Set();
    // History: the reader and packer, the pending flush, and tasks whose explicit action explains their next change.
    this.historyStore = new HistoryStore(this.app.vault.adapter, { cache: this.localFile("history-entries.json"), logger: plugin.logger });
    this.flushPlan = null; this.flushing = null; this.flushes = 0; this.explained = new Map();
    this.baselineTimer = null; this.pendingBaseline = null; this.baselineFlush = null;
    // What views read. `revision` rises only when the records, the documents, the quarantined notes or the diagnostics
    // really changed, and `orbit-workspace:changed` fires only then (publish). stateKey is the signature of the sources
    // behind the records; `settled` says that the last scan's index reached the baseline or a pending flush.
    // recordsRevision is the narrower number: it rises only when the records or the quarantined notes changed, not when
    // a note without items was saved (which changes `documents`, and so `revision`).
    this.revision = 0; this.recordsRevision = 0; this.stateKey = ""; this.itemsKey = ""; this.shown = ""; this.relationKey = ""; this.journalSeen = undefined; this.settled = false;
    // Notes that could not be indexed, by path: { message, since }. Their last good records stay; only they refuse writes.
    this.quarantine = new Map();
    // Vault creates, deletes and renames seen: with movesSeen it dates what follow() found for a record.
    this.vaultGeneration = 0; this.relationMemo = new WeakMap(); this.projections = new WeakMap();
    // Archived and deleted IDs that a history record already names (any observer's), so no device records them again.
    this.recorded = { archived: new Set(), deleted: new Set() };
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
  // This device's index snapshot of an observer (0.1.0): device-local, compact JSON, only what the baseline needs
  // (baselineItem). Builds before 0.1.0 wrote whole items to the store (state/index/<login>.json), where every scan's
  // rewrite of about 0.5 MB went through Git to every device; that shared copy is never read or written any more.
  localIndexPath(actor) { return this.localFile(`index/${actor}.json`); }
  members() { return this.plugin.getMembers?.() || this.plugin.api?.getMembers?.() || [...this.roster, ...this.plugin.journal.list("member").map(record => ({ id: record.id, ...record.values }))]; }
  enqueue(operation) { const result = this.queue.then(operation); this.queue = result.catch(() => {}); return result; }
  // Per-file write lock (for member task notes and multi-file rollovers in deterministic path order).
  queueEdit(path, operation) {
    const prev = this.editQueue.get(path) || Promise.resolve();
    const result = prev.then(operation);
    const tail = result.catch(() => {});
    this.editQueue.set(path, tail);
    tail.finally(() => { if (this.editQueue.get(path) === tail) this.editQueue.delete(path); });
    return result;
  }
  queueEdits(paths, operation) {
    const ordered = [...new Set(paths.filter(Boolean))].sort();
    const next = index => index >= ordered.length ? operation() : this.queueEdit(ordered[index], () => next(index + 1));
    return next(0);
  }
  async readyAccess() { await this.plugin.access?.ready?.(); }
  accessDoc(source) {
    if (!source?.values) return undefined;
    return {
      owner: source.values.owner || "",
      permission: source.values.permission || "team",
      editors: Array.isArray(source.values.editors) ? source.values.editors : [],
      assignees: Array.isArray(source.assignees) ? source.assignees : (Array.isArray(source.values.assignees) ? source.values.assignees : []),
    };
  }
  accessVerdict(action, path, { doc, to, actor = this.actor } = {}) {
    const host = this.plugin.access;
    if (typeof host?.can !== "function") return null;
    return host.can(action, path, { actor, ...(to !== undefined ? { to } : {}), ...(doc !== undefined ? { doc } : {}) });
  }
  accessDenied(verdict) {
    return Boolean(verdict && !verdict.ok && (verdict.enforced || ["loading", "protected", "manage", "unknown"].includes(verdict.reason)));
  }
  assertAccess(action, path, options = {}) {
    const verdict = this.accessVerdict(action, path, options);
    if (!this.accessDenied(verdict)) return;
    const host = this.plugin.access;
    const owners = Array.isArray(verdict.owners) && verdict.owners.length ? ` (${verdict.owners.map(id => `@${id}`).join(", ")})` : "";
    const message = typeof host?.refusalText === "function"
      ? host.refusalText(verdict, action, path)
      : t("Access rules restrict {action} on {path}{owners}.", { action, path, owners });
    throw new Error(message);
  }
  allowedSource(path) {
    if (!inScope(path, this.scope) && !(safePath(path) && this.personalPaths.has(path) && !this.scope.excludedFolders.some(folder => within(path, folder)))) return false;
    try { this.plugin.validateNotePath(path); return true; } catch { return false; }
  }
  // Records as consumers see them: a task's related documents and source note at their current paths (stored paths
  // follow renames and moves through Identity's PathMoves; see follow()).
  // Every call hands out its own copies; the index keeps one object per record and never copies it for a scan.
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
  // Where a record's linked documents and its related note live now (an inline task's note is its source): found once
  // per record, and again only after a move or a vault create, delete or rename. null for a record that names no other
  // document, which is most of them.
  relations(record) {
    const values = record?.values, links = Array.isArray(values?.links) && values.links.length > 0;
    const note = typeof values?.note === "string" && values.note !== "" && values.note !== record.source?.path;
    if (!links && !note) return null;
    const key = `${this.movesSeen}:${this.vaultGeneration}`, cached = this.relationMemo.get(record);
    if (cached?.key === key) return cached;
    const found = { key, links: links ? this.followLinks(values.links, record.source?.personal ? this.metaHints(record.source.text, record.source.path) : []) : null, note: note ? this.follow(values.note) : null };
    this.relationMemo.set(record, found);
    return found;
  }
  // A copy of an index record as consumers see it, with its documents at their current paths.
  view(record) {
    const copy = cloneRecord(record), moved = this.relations(record);
    if (moved?.links) copy.values.links = [...moved.links];
    if (moved?.note) copy.values.note = moved.note;
    return copy;
  }
  // One string for where every record's documents live now; it changes when a move changed what consumers read.
  relationSignature() {
    const rows = [];
    for (const record of this.records.values()) { const moved = this.relations(record); if (moved) rows.push([record.id, moved.links, moved.note]); }
    return stable(rows);
  }
  // The recorded projection of an index or baseline item (history-store.js observedItem) with its related note where
  // it lives now: { item, text } (text is key-order independent JSON, for comparing). Computed once per item, and again
  // after a move or a vault change only for an item whose note is another document.
  projection(record) {
    const note = record?.values?.note, moving = typeof note === "string" && note !== "" && note !== record.source?.path;
    const key = moving ? `${this.movesSeen}:${this.vaultGeneration}` : "", cached = this.projections.get(record);
    if (cached?.key === key) return cached;
    const item = clone(observedItem(record));
    if (moving && item.values) item.values.note = this.follow(note);
    const found = { key, item, text: stable(item) };
    this.projections.set(record, found);
    return found;
  }
  // Task IDs preserved from the local baseline for files currently quarantined (covers cold-start quarantine).
  quarantinedPersistedIds() {
    const ids = new Set();
    if (!this.quarantine.size || !Array.isArray(this.persisted?.items)) return ids;
    for (const item of this.persisted.items) if (typeof item?.id === "string" && item?.source?.path && this.quarantine.has(item.source.path)) ids.add(item.id);
    return ids;
  }
  hasQuarantinedTaskSource() {
    for (const path of this.quarantine.keys()) if (isPersonalTaskPath(path) || within(path, place("tasks"))) return true;
    return false;
  }
  // Whether `refId` in `values.related` is known deleted, archived, or missing in a complete task index.
  isStaleRelated(refId, ownerId = "", preserved = null) {
    if (typeof refId !== "string" || !refId || refId === ownerId) return true;
    if (this.deletedIds.has(refId) || this.archivedIds.has(refId)) return true;
    const target = this.records.get(refId);
    if (target?.values?.archived) return true;
    if (target || preserved?.has(refId) || this.plugin.journal.get("task", refId) || this.plugin.journal.isCold?.("task", refId)) return false;
    return Boolean(this.stateKey) && !this.diagnostics.length && !this.hasQuarantinedTaskSource();
  }
  // The stored paths of one task's data (member task JSON or index values) that moved, plus dead/archived related IDs:
  // { links?, note?, related? }, or null. `hints` are the meta line's documents (metaHints).
  staleRelations(data, hints = [], preserved = null) {
    const patch = {};
    if (Array.isArray(data?.links) && data.links.length) { const links = this.followLinks(data.links, hints); if (stable(links) !== stable(data.links)) patch.links = links; }
    if (typeof data?.note === "string" && data.note) { const note = this.follow(data.note); if (note !== data.note && safePath(note)) patch.note = note; }
    if (Array.isArray(data?.related) && data.related.length) {
      const seen = new Set(), kept = [];
      for (const refId of data.related) {
        if (seen.has(refId) || this.isStaleRelated(refId, data.id || "", preserved)) continue;
        seen.add(refId); kept.push(refId);
      }
      if (stable(kept) !== stable(data.related)) patch.related = kept;
    }
    return Object.keys(patch).length ? patch : null;
  }
  ensureQueryIndex() {
    const cache = this.queryCache;
    if (cache
      && cache.recordsRef === this.records
      && cache.recordsSize === this.records.size
      && cache.recordsRevision === this.recordsRevision) {
      return cache;
    }
    const rawAll = [...this.records.values()];
    const sorted = new Array(rawAll.length);
    for (let index = 0; index < rawAll.length; index++) {
      const record = rawAll[index];
      sorted[index] = {
        record,
        index,
        key: createdKey(record),
        searchLower: `${record.values.title} ${record.source.path}`.toLowerCase(),
      };
    }
    sorted.sort((a, b) => a.key[0] - b.key[0] || b.key[1] - a.key[1] || a.index - b.index);
    const byStatus = new Map();
    const byKind = new Map();
    for (let i = 0; i < sorted.length; i++) {
      const entry = sorted[i];
      const status = entry.record.values.status;
      let statusBucket = byStatus.get(status);
      if (!statusBucket) { statusBucket = []; byStatus.set(status, statusBucket); }
      statusBucket.push(entry);
      const kind = entry.record.nativeKind;
      let kindBucket = byKind.get(kind);
      if (!kindBucket) { kindBucket = []; byKind.set(kind, kindBucket); }
      kindBucket.push(entry);
    }
    const next = {
      recordsRef: this.records,
      recordsSize: this.records.size,
      recordsRevision: this.recordsRevision,
      rawAll,
      sorted,
      byStatus,
      byKind,
      converted: null,
      assignedByWho: new Map(),
    };
    this.queryCache = next;
    return next;
  }
  // includeArchived only reveals records flagged orbit_archived; sources under Archive are never scanned or returned.
  // `member` (a login, or "@me") keeps what is related to that member by the one definition in relevance.js, without
  // broadcasts: tasks assigned to them or waiting for them as owner, mentions that name them and were not converted.
  // Newest first (0.1.0): by `createdAt`, else a timestamp rank, else the higher rank; records without either keep their order.
  query({ member = "", status = "", kind = "", text = "", includeArchived = false } = {}) {
    const who = member === "@me" ? this.actor : member;
    if (member && !who) return [];
    const idx = this.ensureQueryIndex();
    let candidates;
    if (status && kind) {
      const sList = idx.byStatus.get(status) || [];
      const kList = idx.byKind.get(kind) || [];
      candidates = sList.length <= kList.length ? sList : kList;
    } else if (status) {
      candidates = idx.byStatus.get(status) || [];
    } else if (kind) {
      candidates = idx.byKind.get(kind) || [];
    } else {
      candidates = idx.sorted;
    }
    if (!candidates.length) return [];
    let context = null;
    if (member) {
      if (!idx.converted) idx.converted = convertedMentions(idx.rawAll);
      let assigned = idx.assignedByWho.get(who);
      if (!assigned) {
        assigned = assignedDocuments(idx.rawAll, who);
        idx.assignedByWho.set(who, assigned);
      }
      context = { converted: idx.converted, assignedDocuments: assigned, broadcast: false };
    }
    const needle = text ? text.toLowerCase() : "";
    const out = [];
    for (let i = 0; i < candidates.length; i++) {
      const entry = candidates[i];
      const r = entry.record;
      if (status && r.values.status !== status) continue;
      if (kind && r.nativeKind !== kind) continue;
      if (!includeArchived && r.values.archived) continue;
      if (needle && !entry.searchLower.includes(needle)) continue;
      if (member && !relatedTo(r, who, context)) continue;
      out.push(this.view(r));
    }
    return out;
  }
  async start() {
    this.plugin.registerEvent(this.app.vault.on("create", file => {
      this.vaultChanged(file.path);
      if (file.path === place("scope")) { void this.loadScope().then(() => this.schedule()).catch(e => this.fail(e)); return; }
      if (this.allowedSource(file.path)) this.schedule();
    }));
    this.plugin.registerEvent(this.app.vault.on("modify", file => {
      this.boardFileChanged(file.path);
      if (file.path === place("scope")) { void this.loadScope().then(() => this.schedule()).catch(e => this.fail(e)); return; }
      if (this.allowedSource(file.path) || file.path === this.scope.rosterSource) this.schedule();
    }));
    this.plugin.registerEvent(this.app.vault.on("delete", file => {
      this.vaultChanged(file.path);
      if (file.path === place("scope")) { this.scopeLoaded = false; this.scopeError = "Shared scope settings were removed. Restore and review them before scanning."; this.fail(new Error(this.scopeError)); return; }
      // A deleted source, or the first half of a synced move, leaves the live index at once.
      if (this.dropSource(file.path) || this.allowedSource(file.path)) this.schedule();
    }));
    this.plugin.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      this.vaultChanged(file.path); this.vaultChanged(oldPath);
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
    // New moves (Git or this session) change where stored paths resolve: no rescan is needed, and views re-read the
    // records only when a move changed where one of their documents is.
    this.plugin.registerEvent(this.app.workspace.on("orbit-moves:changed", () => {
      if (this.disposed) return;
      this.movesSeen++;
      const key = this.relationSignature();
      if (key !== this.relationKey) { this.relationKey = key; this.recordsRevision++; this.publish(true); }
      if (validLogin(this.actor)) this.scheduleRepair(); // Moves from Git or this session: repair this member's own file.
    }));
    await this.loadScope();
    if (this.actor) { await this.ensureStore(); await this.mirrorLegacy(); }
    void this.loadArchived(); // Never delays the first scan: on a device without an entry cache it reads every record once.
    await this.scan();
    this.schedulePacking();
  }
  // A vault create, delete or rename: what follow() found for a record may no longer hold, and a change in the history
  // folders means the reader's listing is out of date.
  vaultChanged(path) {
    this.vaultGeneration++;
    if (typeof path === "string" && (within(path, place("history")) || within(path, place("historyPacks")))) this.historyStore.invalidate?.();
    this.boardFileChanged(path);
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
    for (const path of [...this.quarantine.keys()]) if (gone(path)) this.quarantine.delete(path);
    linkChildren([...this.records.values()]);
    for (const record of this.records.values()) if (Array.isArray(record.relatedIds) && record.relatedIds.length) {
      record.relatedIds = record.relatedIds.filter(refId => !this.archivedIds.has(refId) && !this.deletedIds.has(refId) && !this.records.get(refId)?.values?.archived);
    }
    // The sources' signature no longer describes the records, so the next scan builds and publishes them again.
    this.stateKey = ""; this.itemsKey = ""; this.lastCleanScan = null; this.queryCache = null; if (ids.length) this.recordsRevision++;
    this.publish(true);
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
  // Restores the IDs of sources that moved into an archive or were deleted on the shared branch, so Posts hides their
  // threads: from the history records that say so (any observer's `moved-to-archive` and `source-deleted`), through the
  // reader's entry cache. It runs beside the first scan; an ID whose source is indexed again stays out.
  async loadArchived() {
    try {
      const { archived, deleted } = await this.historyStore.removedItems();
      if (this.disposed) return;
      let added = false;
      for (const [ids, known, live] of [[archived, this.recorded.archived, null], [deleted, this.recorded.deleted, this.deletedIds]]) for (const id of ids) {
        if (this.records.has(id)) continue;
        known.add(id); live?.add(id);
        if (!this.archivedIds.has(id)) { this.archivedIds.add(id); added = true; }
      }
      if (added && this.stateKey) this.publish(true); // The first scan already published without them.
    } catch (error) { this.plugin.logger?.warn?.("history.removed-items-failed", { error: error?.name || "Error" }); }
  }
  fail(error) { this.diagnostics = [error.message]; this.publish(); }
  schedule() {
    if (this.disposed) return;
    clearTimeout(this.timer); this.timer = setTimeout(() => { void this.scan().catch(e => this.fail(e)); }, 900);
  }
  async loadScope() {
    const generation = this.scopeLoad = (this.scopeLoad || 0) + 1;
    if (!this.scopeLoaded) this.scopeError = "Shared scope is being validated; wait before scanning or writing.";
    try {
      const path = place("scope"); assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), path);
      const exists = await this.app.vault.adapter.exists(path);
      if (!exists && this.scopeConfigured) throw new Error("Settings disappeared. Restore the reviewed scope.");
      const next = exists ? validateScope(JSON.parse(await this.app.vault.adapter.read(path))) : clone(DEFAULT_SCOPE);
      if (generation !== this.scopeLoad) return;
      const moved = JSON.stringify(this.scope) !== JSON.stringify(next);
      this.scope = next; this.scopeConfigured = exists; this.scopeLoaded = true; this.scopeError = "";
      // Which pages are under review follows the scope: listeners of the review list ask again (no path: all of it).
      if (moved) this.app.workspace.trigger("orbit-reviews:changed");
    } catch (error) {
      if (generation !== this.scopeLoad) return;
      this.scopeLoaded = false;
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
        await this.app.vault.create(path, `${serialize({ added: localDate(), updated: localDate(), workspace: "agent" })}\n${storeReadme(layout, root, folder)}`);
      }
    }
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
    if (!this.scope.rosterSource) { this.roster = []; this.rosterMemo = null; return; }
    const path = this.scope.rosterSource;
    if (!safePath(path)) throw new Error("Unsafe roster source.");
    this.plugin.validateNotePath(path);
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || file.stat.size > 1048576) throw new Error("Roster source is missing or too large.");
    const rosterStamp = Number.isFinite(file.stat?.mtime) && file.stat.mtime > 0
      ? `${path}\0${file.stat.size}:${file.stat.mtime}:${file.stat.ctime}\0${this.actor || ""}\0${currentLayout()}`
      : null;
    if (rosterStamp && this.rosterMemo?.stamp === rosterStamp) {
      const membersPath = this.actor ? place("members") : "";
      if (!membersPath || await this.app.vault.adapter.exists(membersPath)) {
        this.roster = this.rosterMemo.roster;
        return;
      }
    }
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
    if (rosterStamp) this.rosterMemo = { stamp: rosterStamp, roster: this.roster };
  }
  async scanOnce() {
    const span = this.plugin.logger?.span?.("workspace.scan");
    try { return await this.scanSources(); }
    catch (error) { this.plugin.logger?.warn?.("workspace.scan-failed", { error: error?.message }); throw error; }
    finally { span?.end({ files: this.files.size, items: this.records.size, quarantined: this.quarantine.size }); }
  }
  async scanSources() {
    if (this.scopeError) throw new Error(this.scopeError);
    if (this.plugin.settingsTrusted === false) throw new Error("Local exclusions are unavailable; scanning is stopped.");
    const generation = this.scopeLoad || 0;
    const scopeChanged = () => Boolean(this.scopeError) || generation !== (this.scopeLoad || 0);
    const checkScope = () => { if (scopeChanged()) throw new Error(this.scopeError || "Watched scope changed during scanning. Refresh before continuing."); };
    // Sources deleted or moved out of scope while this scan runs stay dropped in its result, without a diagnostic.
    const moved = this.movedPaths = new Set(), left = path => [...moved].some(prefix => within(path, prefix));
    await this.syncRoster(); checkScope();
    const sourceFiles = this.app.vault.getMarkdownFiles().filter(file => this.allowedSource(file.path));
    if (sourceFiles.length > this.scope.maxFiles) throw new Error("Watched scope exceeds 5000 notes. Narrow the folders before scanning.");
    // Deterministic file order: live personal task files before ordinary notes before rolled period files, so an ID in
    // an archive file can never quarantine the live task file.
    const fileRank = path => isLiveTaskPath(path) ? 0 : isRolledTaskPath(path) ? 2 : 1;
    sourceFiles.sort((a, b) => fileRank(a.path) - fileRank(b.path) || a.path.localeCompare(b.path));
    // Incremental: a note whose size and times in Obsidian's index are unchanged since its last clean parse, for the same
    // members and store layout, reuses that parse without being read again, and the index reuses the parse's records
    // as they are: a scan copies nothing. A note that failed is read and parsed again on every scan, so its message
    // stays exact.
    const members = this.members(), context = `${currentLayout()}\0${JSON.stringify(members)}`, parsed = this.parsed ||= new Map();
    const listedPaths = new Set(sourceFiles.map(file => file.path));
    for (const path of [...parsed.keys()]) if (!listedPaths.has(path)) parsed.delete(path);
    // One note that cannot be indexed never stops the scan: it is quarantined (`failed`: path → { stage, message }), its
    // last good records stay, and only writes to it are refused (assertSourceEditor).
    const results = new Array(sourceFiles.length), failed = new Map(), misses = [];
    for (let index = 0; index < sourceFiles.length; index++) {
      if (this.disposed) return;
      checkScope();
      const file = sourceFiles[index], listed = file.path;
      try {
        if (file.stat.size > this.scope.maxFileBytes) throw new Error("Source exceeds 1 MiB; narrow or split it.");
        const path = file.path;
        // Without a modification time (synthetic adapters) nothing is reused.
        const stampOf = () => Number.isFinite(file.stat?.mtime) && file.stat.mtime > 0 ? `${file.stat.size}:${file.stat.mtime}:${file.stat.ctime}\0${context}` : null;
        const stamp = stampOf(), earlier = stamp ? parsed.get(path) : null;
        const parse = earlier?.stamp === stamp ? earlier : null;
        if (!parse) {
          parsed.delete(path);
          misses.push({ index, file, path, listed, stamp, stampOf });
        } else {
          if (this.app.vault.getAbstractFileByPath(path) !== file) throw new Error("Source moved or was replaced during scanning; refresh the scope.");
          if (parse.document.file !== file) parse.document = { ...parse.document, file };
          if (isPersonalTaskPath(path)) this.personalPaths.add(path);
          results[index] = { path, parse };
        }
      } catch (e) {
        if (scopeChanged()) throw e;
        parsed.delete(listed); if (!left(listed)) failed.set(listed, { stage: "parse", message: e.message });
      }
    }
    for (let at = 0; at < misses.length; at += SCAN_BATCH) {
      if (this.disposed) return;
      checkScope();
      let scopeError = null;
      await Promise.all(misses.slice(at, at + SCAN_BATCH).map(async ({ index, file, path, listed, stamp, stampOf }) => {
        try {
          const raw = await this.app.vault.read(file); checkScope();
          if (file.path !== path || this.app.vault.getAbstractFileByPath(path) !== file || !this.allowedSource(path)) throw new Error("Source moved or was replaced during scanning; refresh the scope.");
          if (Buffer.byteLength(raw, "utf8") > this.scope.maxFileBytes) throw new Error("Source exceeds 1 MiB; narrow or split it.");
          const rawHash = digest(raw);
          const lfHash = raw.includes("\r\n") || raw.charCodeAt(0) === 0xFEFF ? digest(raw.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "")) : rawHash;
          let cachedYaml, yamlParsed = false;
          const onceParseYaml = text => (yamlParsed ? cachedYaml : (yamlParsed = true, cachedYaml = parseYaml(text)));
          const fm = splitFrontmatter(raw, onceParseYaml).properties;
          const documentKey = fm.orbit_document_id || "";
          if (documentKey && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(documentKey)) throw new Error("Invalid orbit_document_id; review the source identity.");
          const records = scanMarkdown(path, raw, onceParseYaml, members);
          const parse = { stamp, records, document: { ...this.documentSnapshot(path, raw, { fm, documentHash: rawHash, editorHash: lfHash }), documentKey, file }, signature: rawHash };
          // A note read while its stamp changed is parsed again next time.
          if (stamp && stampOf() === stamp) parsed.set(path, parse);
          if (isPersonalTaskPath(path)) this.personalPaths.add(path); // Period pages too: Orbit's data, never attributed.
          results[index] = { path, parse };
        } catch (e) {
          if (scopeChanged()) scopeError = scopeError || e; // The scope's problem, not this note's.
          else { parsed.delete(listed); if (!left(listed)) failed.set(listed, { stage: "parse", message: e.message }); }
        }
      }));
      if (scopeError) throw scopeError;
      checkScope();
    }
    const entries = results.filter(Boolean);
    // The signature of everything the records come from: the context, each indexed note's content in scan order, and
    // each quarantined note with its message and the content its last good records came from.
    // `itemsOnly` leaves out the notes that hold no item: the signature of the records alone (recordsRevision).
    const signature = itemsOnly => digest(`${context}\0${entries.filter(entry => !failed.has(entry.path) && !left(entry.path) && (!itemsOnly || entry.parse.records.length)).map(entry => `${entry.path}\0${entry.parse.signature}`).join("\0")}\0\0${
      [...failed].filter(([path]) => !left(path)).map(([path, problem]) => `${path}\0${problem.message}\0${this.files.get(path) || ""}`).join("\0")}`);
    const keyOf = () => signature(false);
    let journalRevision; try { journalRevision = this.plugin.journal.revision?.(); } catch { journalRevision = undefined; }
    let fastSame = false;
    if (!misses.length && !failed.size && !this.quarantine.size && !moved.size
      && journalRevision !== undefined && journalRevision === this.journalSeen && this.stateKey
      && this.lastCleanScan?.context === context && this.lastCleanScan.entries.length === entries.length) {
      fastSame = true;
      for (let i = 0; i < entries.length; i++) {
        if (entries[i].parse !== this.lastCleanScan.entries[i].parse || entries[i].path !== this.lastCleanScan.entries[i].path) {
          fastSame = false;
          break;
        }
      }
    }
    // The same sources, members and journal as the last scan, and nothing quarantined then or now: the index stands.
    const same = fastSame || (!failed.size && !this.quarantine.size && journalRevision !== undefined && journalRevision === this.journalSeen && keyOf() === this.stateKey);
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
      for (const { path, parse } of entries) {
        // An ID that an earlier note already holds quarantines the later note only.
        const clash = parse.records.find(record => next.has(record.id));
        if (clash) { failed.set(path, { stage: "duplicate-id", message: `Duplicate task/block ID ${clash.id}. Keep both sources and resolve the ID before editing.` }); continue; }
        for (const record of parse.records) next.set(record.id, record);
        if (next.size > 10000) throw new Error("More than 10000 indexed items; narrow the watched folders.");
        signatures.set(path, parse.signature); documents.set(path, parse.document);
      }
      for (const [path, problem] of [...failed]) quarantine(path, problem.stage, problem.message);
      // Validate parent chains across files as well as within each personal task note. A broken chain quarantines the
      // note of the task that has it; the pass then starts again, because other chains may run through that note.
      const depths = new Map();
      for (let again = true; again;) {
        again = false; depths.clear();
        for (const record of next.values()) {
          if (!record.source.managed || failed.has(record.source.path)) continue;
          const seen = new Set([record.id]); let parentId = record.values.parentId || "", depth = 0, problem = "";
          while (parentId) {
            if (seen.has(parentId)) { problem = "task parents form a cycle."; break; }
            seen.add(parentId);
            const parent = next.get(parentId) || this.plugin.journal.get("task", parentId);
            if (!parent || Object.keys(parent.conflicts || {}).length) { problem = "task parent is missing or conflicted."; break; }
            depth++; parentId = parent.values.parentId || "";
          }
          if (problem) { quarantine(record.source.path, "parent", problem); again = true; break; }
          depths.set(record, depth);
        }
      }
      // A note that indexes again is writable again, also for the reconciliation below.
      for (const path of [...this.quarantine.keys()]) if (!failed.has(path)) this.quarantine.delete(path);
      // Reconcile the checkbox and Bases property only in our explicit task-note format.
      // A first observation does not guess which side won a pre-existing disagreement.
      const disagreements = new Map();
      for (const record of next.values()) {
        const before = this.records.get(record.id);
        if (!record.source.managed || !before || before === record || failed.has(record.source.path) || disagreements.has(record.source.path)
          || before.source.documentHash === record.source.documentHash || left(record.source.path)) continue;
        const checkboxChanged = record.source.checkbox !== before.source.checkbox;
        const propertyChanged = record.values.status !== before.values.status;
        if (checkboxChanged && propertyChanged && (record.values.status === "done") !== (record.source.checkStatus === "done")) {
          disagreements.set(record.source.path, "checkbox and status changed incompatibly; review both values."); continue;
        }
        const completionMismatch = (record.values.status === "done") !== (record.source.checkStatus === "done");
        const reposition = record.source.personal && propertyChanged && record.source.section !== record.values.status;
        if ((checkboxChanged !== propertyChanged && completionMismatch) || reposition) {
          if (!canEdit(record, this.actor, { admin: false }) || this.accessDenied(this.accessVerdict("edit", record.source.path, { doc: this.accessDoc(documents.get(record.source.path)), actor: this.actor }))) continue; // An observer (an admin too) does not reconcile an owner-only or access-restricted task.
          try {
            const desired = checkboxChanged && !propertyChanged && completionMismatch ? record.source.checkStatus : record.values.status;
            await this.writeManaged(record, { status: desired }, "native-bases-reconcile", null);
            this.pending = true; return;
          } catch (e) { disagreements.set(record.source.path, e.message); }
        }
      }
      for (const [path, message] of disagreements) quarantine(path, "reconcile", message);
      for (const [id, record] of next) if (left(record.source.path)) next.delete(id);
      for (const path of [...signatures.keys()]) if (left(path)) { signatures.delete(path); documents.delete(path); }
      for (const path of [...failed.keys()]) if (left(path)) failed.delete(path);
      checkScope();
      const key = keyOf(), itemsKey = signature(true), since = new Date().toISOString();
      // From here to the swap nothing waits, so no reader sees half of a scan.
      for (const [record, depth] of depths) if (next.get(record.id) === record) { record.depth = depth; record.parentId = record.values.parentId || ""; }
      linkChildren([...next.values()]); // childIds and progress span files: member subtasks and nested inline todos.
      const hasQuarantinedTask = [...failed.keys()].some(p => isPersonalTaskPath(p) || within(p, place("tasks")));
      const preservedIds = !failed.size || !Array.isArray(this.persisted?.items) ? null
        : new Set(this.persisted.items.filter(item => typeof item?.id === "string" && item?.source?.path && failed.has(item.source.path)).map(item => item.id));
      for (const record of next.values()) if (Array.isArray(record.relatedIds) && record.relatedIds.length) {
        record.relatedIds = record.relatedIds.filter(refId => !this.archivedIds.has(refId) && !this.deletedIds.has(refId) && !next.get(refId)?.values?.archived
          && (next.has(refId) || hasQuarantinedTask || preservedIds?.has(refId) || Boolean(this.plugin.journal.get("task", refId)) || Boolean(this.plugin.journal.isCold?.("task", refId))));
      }
      for (const [path, problem] of failed) if (!this.quarantine.has(path)) this.plugin.logger?.warn?.("workspace.quarantined", { path, stage: problem.stage });
      this.records = next; this.files = signatures; this.documents = documents; this.stateKey = key; this.journalSeen = journalRevision;
      this.queryCache = null;
      this.lastCleanScan = !failed.size && !moved.size ? { context, entries } : null;
      if (itemsKey !== this.itemsKey) { this.itemsKey = itemsKey; this.recordsRevision++; }
      this.quarantine = new Map([...failed].map(([path, problem]) => [path, { stage: problem.stage, message: problem.message, since: this.quarantine.get(path)?.since || since }]));
      // A source that is indexed again is no longer archived or deleted.
      for (const id of [...this.archivedIds]) if (next.has(id)) { this.archivedIds.delete(id); this.deletedIds.delete(id); this.recorded.archived.delete(id); this.recorded.deleted.delete(id); }
      this.relationKey = this.relationSignature();
      // Repair after a parent task's title changed (since the prior scan), or on first scan when stale links, duplicate
      // rolled-file IDs, or rollover-eligible closed tasks actually exist.
      const titles = stable([...new Set([...next.values()].filter(record => record.source.personal && record.values.parentId).map(record => record.values.parentId))].sort().map(id => [id, next.get(id)?.values.title ?? null]));
      const ownLive = validLogin(this.actor) ? [...documents.keys()].find(p => isLiveTaskPath(p) && documents.get(p)?.values.owner === this.actor && !failed.has(p)) : "";
      const preserved = this.quarantinedPersistedIds();
      const needsOwnRepair = validLogin(this.actor) && [...next.values()].some(record => record.source.personal && documents.get(record.source.path)?.values.owner === this.actor
        && canEdit(record, this.actor, { admin: false }) && this.needsRepair(record.values, record.source.text, record.source.path, next.get(record.values.parentId)?.values.title, preserved));
      const needsStartupRepair = this.parentTitles === null && validLogin(this.actor) && (
        needsOwnRepair
        || [...failed.entries()].some(([p, prob]) => prob.stage === "duplicate-id" && isRolledTaskPath(p))
        || Boolean(ownLive && ((documents.get(ownLive)?.file?.stat?.size || 0) > ROLL_BYTES || [...next.values()].some(r => r.source.path === ownLive && ["done", "canceled"].includes(r.values.status))))
      );
      if ((this.parentTitles !== null && titles !== this.parentTitles && validLogin(this.actor)) || needsStartupRepair || (needsOwnRepair && this.repairScheduledFor !== key)) {
        this.repairScheduledFor = key;
        this.scheduleRepair();
      }
      this.parentTitles = titles;
      // A task reopened in one of this member's period pages returns to the live file in the repair slot.
      if (validLogin(this.actor) && [...next.values()].some(record => record.source.personal && isRolledTaskPath(record.source.path) && !["done", "canceled"].includes(record.values.status)
        && documents.get(record.source.path)?.values.owner === this.actor)) this.scheduleRepair();
    }
    this.diagnostics = [];
    // An unchanged index needs no comparison with the baseline, unless the last one failed or a flush waits: then a
    // deletion or an archive move that became known since (orbit-identity:lifecycle) is written at once.
    if (this.actor && (!same || !this.settled || this.flushPlan)) {
      try { await this.persistIndex(); this.settled = true; } catch (e) { this.settled = false; this.diagnostics.push(`Agent index/history: ${e.message}`); }
    }
    this.publish();
  }
  // The index snapshot is this device's baseline. A scan that differs from it only outside observedItem writes nothing;
  // a meaningful change schedules one flush. A move into an archive and a deletion are written at once, pending changes
  // first, because writing the snapshot moves the baseline. A device without a snapshot (a new device of a member, a
  // cleared plugin folder) takes the current scan as its baseline and records nothing: what changed before it looked
  // is other devices' to record.
  async persistIndex() {
    const actor = this.actor, generation = this.scopeLoad || 0;
    if (this.flushing) await this.flushing.catch(() => {}); // Never compare against a baseline a flush is moving.
    this.assertActor(actor); if (generation !== (this.scopeLoad || 0)) throw new Error("Scope changed before index persistence.");
    let baseline = this.persisted?.observer === actor ? this.persisted : null;
    if (!baseline) baseline = this.persisted = await this.storedIndex(actor);
    if (!baseline) { this.cancelFlush(); return this.commitHistory({ actor, generation }); }
    const plan = this.observation(baseline, this.records);
    if (plan.archived.length || plan.deleted.length) { this.cancelFlush(); return this.commitHistory({ actor, generation }); }
    if (!plan.changed.length) {
      this.cancelFlush(); // A change and its reversal leave nothing to record.
      // A snapshot of whole items (builds before 0.1.0-dev.5) becomes the compact form once nothing waits on it.
      if (baseline.items.some(item => Array.isArray(item?.heads))) await this.writeBaseline(actor, new Map(this.records));
      return;
    }
    this.scheduleFlush(actor, generation, plan.signature);
  }
  // This device's snapshot of the observer, or null (none yet, or one that cannot be read: it is derived, so the next
  // write replaces it).
  async storedIndex(actor) {
    const adapter = this.app.vault.adapter, path = this.localIndexPath(actor);
    try {
      if (!await adapter.exists(path)) return null;
      const stored = JSON.parse(await adapter.read(path));
      return stored?.schema === 1 && Array.isArray(stored.items) && stored.observer === actor ? stored : null;
    } catch { return null; }
  }
  // What the baseline keeps of an item: its recorded projection (history-store.js observedItem, long text as a digest)
  // and the two fields that decide whether and by whom a change is recorded (involved, and stable identity).
  baselineItem(record) {
    const item = observedItem(record);
    if (Array.isArray(record.values?.authors) && item.values) item.values.authors = record.values.authors;
    if (record.source?.stable !== undefined && item.source) item.source.stable = record.source.stable;
    return item;
  }
  buildBaseline(actor, records) {
    const prevMs = this.persisted?.observer === actor ? Date.parse(this.persisted.observedAt || "") : NaN;
    const nowMs = Number.isFinite(prevMs) ? Math.max(Date.now(), prevMs + 1) : Date.now();
    return { schema: 1, observer: actor, observedAt: new Date(nowMs).toISOString(), items: [...records.values()].map(record => this.baselineItem(record)) };
  }
  async writeBaselineDisk(snapshot) {
    const adapter = this.app.vault.adapter, path = this.localIndexPath(snapshot.observer), folder = path.slice(0, path.lastIndexOf("/"));
    const text = `${JSON.stringify(snapshot)}\n`;
    if (typeof adapter.mkdir === "function" && !await adapter.exists(folder)) await adapter.mkdir(folder);
    await adapter.write(path, text);
  }
  // Updates this device's in-memory baseline immediately and debounces disk writes, flushing immediately on first write
  // or when explicitly requested (`immediate: true`, or via flushBaseline / unload).
  async writeBaseline(actor, records, { immediate = false } = {}) {
    const snapshot = this.buildBaseline(actor, records);
    this.persisted = JSON.parse(JSON.stringify(snapshot)); // Its own objects: the index's records change with the next scan.
    const adapter = this.app.vault.adapter, path = this.localIndexPath(actor);
    if (immediate || this.disposed || !await adapter.exists(path)) {
      clearTimeout(this.baselineTimer); this.baselineTimer = null; this.pendingBaseline = null;
      return this.writeBaselineDisk(snapshot);
    }
    this.pendingBaseline = snapshot;
    clearTimeout(this.baselineTimer);
    this.baselineTimer = setTimeout(() => { this.baselineTimer = null; void this.flushBaseline().catch(() => {}); }, BASELINE_DELAY_MS);
    this.baselineTimer?.unref?.();
  }
  async flushBaseline() {
    clearTimeout(this.baselineTimer); this.baselineTimer = null;
    const snapshot = this.pendingBaseline;
    if (!snapshot) return this.baselineFlush || null;
    this.pendingBaseline = null;
    const run = (this.baselineFlush || Promise.resolve()).then(() => this.writeBaselineDisk(snapshot));
    this.baselineFlush = run.catch(() => {}).finally(() => { if (this.baselineFlush === run) this.baselineFlush = null; });
    return run;
  }
  // Baseline against the index records by their projections: meaningful changes, and removed records whose source
  // moved into an archive or was deleted (one compact observation of their IDs, never full snapshots). Both sides
  // compare with their related notes at today's paths, so a move (and the repair that stores the new path) is no
  // observed change; the move itself shows in the item's history from moves.history.
  observation(baseline, records) {
    if (this.baselineView?.snapshot !== baseline) this.baselineView = { snapshot: baseline, items: new Map(baseline.items.filter(item => typeof item?.id === "string").map(item => [item.id, item])) };
    const oldItems = this.baselineView.items, newItems = records;
    const before = id => oldItems.has(id) ? this.projection(oldItems.get(id)) : null, after = id => newItems.has(id) ? this.projection(newItems.get(id)) : null;
    const changed = [];
    for (const id of oldItems.keys()) if (!newItems.has(id) || before(id).text !== after(id).text) changed.push(id);
    for (const id of newItems.keys()) if (!oldItems.has(id)) changed.push(id);
    const archived = changed.filter(id => !newItems.has(id) && ((this.archivedIds.has(id) && !this.deletedIds.has(id)) || this.movedToArchive(oldItems.get(id)?.source?.path)));
    // Items of a page deleted on the shared branch are archived with it: they leave the snapshot at once and their
    // threads leave Posts and reminders; a restored page brings them back (the scan takes them out of both sets).
    const deleted = changed.filter(id => !newItems.has(id) && !archived.includes(id) && (this.deletedIds.has(id) || this.sourceDeleted(oldItems.get(id)?.source?.path)));
    for (const id of [...archived, ...deleted]) this.archivedIds.add(id);
    for (const id of deleted) this.deletedIds.add(id);
    const rest = changed.filter(id => !archived.includes(id) && !deleted.includes(id));
    return { oldItems, newItems, archived, deleted, changed: rest, before, after, signature: stable(rest.map(id => [id, after(id)?.text ?? null])) };
  }
  // Writes, for the index as it is now, the observation against the baseline, then a move into an archive, then the
  // snapshot that moves the baseline. While unloading Identity has already cleared the actor, so the flush keeps the
  // captured one; a lost final flush is recorded against the older baseline at the next start.
  async commitHistory({ actor, generation, final = false }) {
    const unloading = () => final || this.disposed || this.plugin.disposed;
    const check = () => {
      if (!unloading()) this.assertActor(actor);
      else if (this.plugin.settingsTrusted === false || this.scopeError || !validLogin(actor) || this.plugin.journal.errors().length) throw new Error("Collaboration data is not writable; the history flush stopped.");
      if (generation !== (this.scopeLoad || 0)) throw new Error("Scope changed before index persistence.");
    };
    check();
    const stored = await this.storedIndex(actor); check();
    // A plugin reload on this device may have written a newer snapshot than the one in memory.
    const memory = this.persisted?.observer === actor ? this.persisted : null;
    const baseline = !memory || (stored && String(stored.observedAt) > String(memory.observedAt)) ? stored : memory;
    // One view of the index for the whole write: a scan may replace the records while a record is being written.
    const records = new Map(this.records);
    if (!baseline) { await this.writeBaseline(actor, records, { immediate: true }); return; }
    const plan = this.observation(baseline, records);
    if (!plan.changed.length && !plan.archived.length && !plan.deleted.length) { this.persisted = baseline; return; }
    if (!unloading()) { await this.ensureStore(); check(); }
    // An item without a stable identity gets a new ID when it is edited, so its appearance or removal would read as an
    // edit of another item: it is recorded only while its ID holds.
    const sameId = id => plan.oldItems.has(id) && plan.newItems.has(id), stableItem = id => (plan.oldItems.get(id) || plan.newItems.get(id))?.source?.stable !== false;
    let kept = plan.changed.filter(id => (sameId(id) || stableItem(id)) && !this.explained.has(id) && involved(plan.oldItems.get(id), plan.newItems.get(id), actor));
    const writes = [];
    // 0.1.0 records only what changed: an item that changed keeps its ID and only the changed fields on both sides
    // (history-store.js changedPair); an item that appeared or left keeps its whole projection. Each device keeps its own
    // baseline, so another device of the same account may already have recorded the same change: a change equal to the
    // account's newest record of that item is not written again.
    const pairs = new Map(kept.filter(sameId).map(id => [id, changedPair(plan.before(id).item, plan.after(id).item)]));
    // A rollover or a return (tidyTaskFiles) is recorded once by the device that made it, never per task and observer.
    for (const [id, pair] of pairs) if (this.movedBetweenTaskFiles(pair)) pairs.delete(id);
    kept = kept.filter(id => !sameId(id) || pairs.has(id));
    if (pairs.size) {
      let latest = new Map();
      try { latest = await this.historyStore.latest([...pairs.keys()], actor); } catch (error) { this.plugin.logger?.warn?.("history.latest-failed", { error: error.message }); }
      kept = kept.filter(id => !pairs.has(id) || !latest.has(id) || !sameChange(latest.get(id), id, pairs.get(id)));
      check();
    }
    if (kept.length) writes.push({ action: "source-observation", actor: null,
      before: kept.filter(id => plan.oldItems.has(id)).map(id => pairs.get(id)?.[0] || plan.before(id).item),
      after: kept.filter(id => plan.newItems.has(id)).map(id => pairs.get(id)?.[1] || plan.after(id).item),
      ...(pairs.size ? { changes: "fields" } : {}), note: OBSERVED });
    // One record per fact is enough for every reader: IDs that a history record of any observer names are not repeated.
    const archived = plan.archived.filter(id => !this.recorded.archived.has(id)), deleted = plan.deleted.filter(id => !this.recorded.deleted.has(id));
    if (archived.length) writes.push({ action: "moved-to-archive", actor: null, ids: archived, note: "Observed sources moving into an archive; their records left the live index." });
    if (deleted.length) writes.push({ action: "source-deleted", actor: null, ids: deleted, note: "Observed sources deleted on the shared branch; their records left the live index and count as archived." });
    for (const record of writes) { check(); await this.appendHistory(actor, record, check); }
    for (const id of archived) this.recorded.archived.add(id);
    for (const id of deleted) this.recorded.deleted.add(id);
    check(); await this.writeBaseline(actor, records, { immediate: unloading() });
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
    this.flushing = this.commitHistory({ actor: plan.actor, generation: plan.generation, final }).finally(() => { this.flushing = null; });
    return this.flushing;
  }
  historyFailed(error) {
    if (this.disposed) return;
    this.diagnostics = [...this.diagnostics, `Agent index/history: ${error.message}`]; this.settled = false; this.publish();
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
    // One line of compact JSON (0.1.0-dev.5): indentation doubled the size of every record.
    const path = recordAt("history", id, record.at), temporary = `${path}.tmp`, text = `${JSON.stringify(record)}\n`;
    if (await adapter.exists(path) || await adapter.exists(temporary)) throw new Error("History UUID collision; nothing was overwritten.");
    await this.ensureFolder(path.slice(0, path.lastIndexOf("/")));
    check();
    if (typeof adapter.rename !== "function") await adapter.write(path, text); // In-memory test adapters only.
    else { await adapter.write(temporary, text); await adapter.rename(temporary, path); }
    this.historyStore.added?.(path, record); // The reader knows its own record without listing the folders again.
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
    const actor = this.actor;
    await this.idle(actor);
    // Inside the pass nothing waits for a scan or a flush: both may be waiting for the reader that the pass holds.
    this.packResult = await this.historyStore.pack(actor, { now, check: async () => this.assertActor(actor), prepare: () => this.ensurePackFolder() });
    return this.packResult;
  }
  // Waits until no scan and no history flush runs, then checks that `actor` may still write.
  async idle(actor) { while (this.running || this.flushing) await (this.running || this.flushing).catch(() => {}); this.assertActor(actor); }
  // Orbit Sync's API (pause, resume, status), or null when the plugin is not there.
  syncApi() {
    const api = this.app.plugins?.plugins?.["orbit-sync"]?.api;
    return typeof api?.pause === "function" && typeof api?.resume === "function" && typeof api?.status === "function" ? api : null;
  }
  // Compacts the store's task history once (history-compact.js): every loose record goes into packs in its compact
  // form, and the loose files go. For a maintainer (the request history.compact checks that). The packs and the removals
  // must reach every device as one commit, so Orbit Sync is paused for the pass and resumed after it; a pause that
  // someone else holds stays theirs, and a device that Orbit Sync does not sync is left to its operator. After a failure
  // the pause stays, so that nothing half-done is shared: the next pass finishes the work. A dry run only reads.
  // Returns the pass's counts and bytes, with `sync`: "paused" (by this pass), "held" (someone's pause), or "none".
  async compactHistory({ dryRun = false } = {}) {
    this.assertWrite(); const actor = this.actor;
    await this.idle(actor);
    const run = () => compactHistory(this.historyStore, { dryRun, check: async () => this.assertActor(actor), prepare: () => this.ensurePackFolder() });
    if (dryRun) return run();
    const sync = this.syncApi(); let state = "none";
    if (sync) {
      let held = null; try { held = sync.status()?.paused || null; } catch { held = null; }
      if (held) state = "held";
      else { try { await sync.pause(0); if (sync.status()?.paused) state = "paused"; } catch { state = "none"; } } // Not syncing this device.
    }
    let result;
    try { result = await run(); }
    catch (error) {
      this.plugin.logger?.warn?.("history.compact-failed", { error: error?.name || "Error" });
      throw new Error(state === "paused" ? t("History compaction stopped before it finished: {error} Orbit Sync stays paused so that nothing half-done is shared. Run the compaction again, then resume the sync.", { error: error?.message || String(error) }) : error?.message || String(error));
    }
    // One loose record says what the pass did. It also keeps the loose folder in the commit: a build before 0.1.0-dev.5
    // reads no pack while that folder is missing, and Git removes a folder whose last file went.
    if (result.removed || result.packs.length) {
      try { await this.audit({ action: "history-compacted", actor, packs: result.packs, records: result.records, bytes: result.bytes }); }
      catch (error) { this.plugin.logger?.warn?.("history.compact-record-failed", { error: error?.name || "Error" }); }
    }
    if (state === "paused") await sync.resume();
    return { ...result, sync: state };
  }
  async ensurePackFolder() {
    await this.ensureFolder(place("historyPacks")); const path = `${place("historyPacks")}/README.md`;
    if (!await this.app.vault.adapter.exists(path)) await this.app.vault.create(path, `${serialize({ added: localDate(), updated: localDate(), workspace: "agent" })}\n${packsReadme(currentLayout())}`);
  }
  // Checks the relations that a write adds, never the whole graph: the previous build and merges of two valid edits can
  // already hold a cycle or name a task that is gone, and such a task must stay editable. `values` are the task's values
  // after the write, `previous` those before it (null for a new task). The rules are task-graph.js's (refusal): a new
  // parent or prerequisite must not close a cycle over parents and prerequisites, a task never waits for its own parent
  // or subtask, and every task named must be a formal task without conflicts. Each edge is checked against the graph
  // with the edges before it already added, so two edges of one write cannot slip past each other. Adding a subtask to
  // a task whose permission is `owner` or `participants` needs the right to edit that task.
  validateRelations(id, values, previous = null) {
    const before = previous || {}, ids = value => Array.isArray(value) ? value.filter(other => typeof other === "string" && other) : [];
    const parent = values.parentId && values.parentId !== (before.parentId || "") ? values.parentId : "";
    const blockers = ids(values.blockedBy).filter(other => !ids(before.blockedBy).includes(other));
    const related = ids(values.related).filter(other => !ids(before.related).includes(other));
    if (parent || blockers.length || related.length) {
      const draft = { ...(this.records.get(id) || { conflicts: {} }), id, values: { ...values, parentId: parent ? "" : values.parentId || "",
        blockedBy: ids(values.blockedBy).filter(other => !blockers.includes(other)), related: ids(values.related).filter(other => !related.includes(other)) } };
      const records = [...this.records.values()].filter(record => record.id !== id);
      for (const task of this.plugin.journal.list("task")) if (task.id !== id && !this.records.has(task.id)) records.push(task);
      records.push(draft);
      const refuse = reason => { if (reason) throw new Error(reason); };
      if (parent) {
        refuse(refusal(records, "parent", parent, id));
        const target = records.find(record => record.id === parent);
        if (["owner", "participants"].includes(target?.values?.permission) && !canEdit(target, this.actor)) throw Object.assign(new Error("Only the people who may edit “{title}” can give it subtasks."), { values: { title: String(target.values.title || "") } });
        draft.values.parentId = parent;
      }
      for (const other of blockers) { refuse(refusal(records, "blocks", other, id)); draft.values.blockedBy.push(other); }
      for (const other of related) refuse(refusal(records, "related", id, other));
    }
    // A link to a deleted decision is inert; it never blocks edits of the task. A packed decision is settled and
    // conflict-free (packing requires both), so the link stays valid while it waits in its pack. Like the relations, the
    // link is checked when a write sets it.
    if (values.decisionId && values.decisionId !== (before.decisionId || "") && !this.plugin.journal.purged?.has(`decision/${values.decisionId}`) && !this.plugin.journal.isCold?.("decision", values.decisionId)) {
      const decision = this.plugin.journal.get("decision", values.decisionId);
      if (!decision || Object.keys(decision.conflicts).length) throw new Error("The linked decision is missing or conflicted.");
    }
  }
  // The subtasks named when a task was created (`children`: [{ id } | { title }]): an existing task is adopted with its
  // own current heads, a title becomes a new subtask with the parent's assignees. Each child stands alone: the result
  // is the task with `children: [{ id?, title?, ok, error? }]`, one entry per child in the given order.
  async attachChildren(record, children, actor) {
    const results = [];
    for (const child of children) {
      const entry = child.id ? { id: child.id } : { title: child.title };
      try {
        this.assertActor(actor);
        if (child.id) {
          const current = this.get(child.id);
          if (!current) throw new Error(REASONS.missing);
          if (current.values.parentId !== record.id) await this.updateTask(child.id, { parentId: record.id }, { expectedHeads: current.heads });
        } else entry.id = (await this.createTask({ title: child.title, parentId: record.id, assignees: record.assignees || [] })).id;
        results.push({ ...entry, ok: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        results.push({ ...entry, ok: false, error: error?.values && typeof error.values === "object" ? t(message, error.values) : message });
      }
    }
    return { ...(this.get(record.id) || record), children: results };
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
    return `${serialize(fm)}\n${MANAGED_NOTICE}\n\n# ${t("Tasks and todos")}\n`;
  }
  async ensurePersonalTasks(member) {
    const actor = this.actor; this.assertActor(actor);
    await this.readyAccess();
    const path = await this.memberTaskPath(member);
    if (await this.app.vault.adapter.exists(path)) return path;
    this.assertActor(actor); this.plugin.validateNotePath(path);
    if (!this.allowedSource(path)) throw new Error("The member task note is explicitly excluded.");
    this.assertAccess("create", path, { actor });
    await this.app.vault.create(path, `${this.personalDocument(member)}\n${emptyRegion()}`);
    return path;
  }
  documentSnapshot(path, raw, pre = null) {
    const fm = pre?.fm ?? splitFrontmatter(raw, parseYaml).properties;
    const documentHash = pre?.documentHash ?? digest(raw);
    const editorHash = pre?.editorHash ?? (raw.includes("\r\n") || raw.charCodeAt(0) === 0xFEFF ? digest(raw.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "")) : documentHash);
    return { values: { owner: documentOwner(fm), authors: documentAuthors(fm), permission: fm.orbit_permission || "team", editors: loginList(fm.orbit_editors) },
      assignees: loginList(fm.orbit_assignees), source: { path, documentHash, editorHash } };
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
    // `children` names subtasks to adopt or create once the task exists (attachChildren); it is no field of the task.
    let children;
    if (values && typeof values === "object" && !Array.isArray(values) && values.children !== undefined) {
      ({ children, ...values } = values);
      if (!Array.isArray(children) || children.length > 100 || children.some(child => !child || typeof child !== "object" || Array.isArray(child) || Object.keys(child).length !== 1
        || !(typeof child.id === "string" ? TASK_ID.test(child.id) && child.id !== id : typeof child.title === "string" && child.title.trim() && child.title.length <= 300 && !/[\r\n\0]/.test(child.title)))
        || new Set(children.filter(child => child.id).map(child => child.id)).size !== children.filter(child => child.id).length) return Promise.reject(new Error("Name up to 100 subtasks, each by the id of an existing task or by a one-line title."));
    }
    const created = this.createOne(values, id, options, actor);
    return children ? created.then(record => this.attachChildren(record, children, actor)) : created;
  }
  createOne(values, id, options, actor) {
    return this.enqueue(async () => {
      this.assertActor(actor); await this.readyAccess();
      validateTaskPatch(values); values = clone(values); this.validateRelations(id, values);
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
      this.assertAccess(file ? "edit" : "create", path, { ...(file ? { doc: this.accessDoc(this.documents.get(path)) } : {}), actor });
      const raw = file ? await this.app.vault.read(file) : "", snapshot = this.documentSnapshot(path, raw);
      if (file) { this.assertSourceEditor(snapshot, file, actor); assertCanEdit(snapshot, actor); this.assertAccess("edit", path, { doc: this.accessDoc(snapshot), actor }); }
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
      await this.queueEdit(path, async () => {
        if (file) await this.app.vault.process(file, current => {
          this.assertSourceEditor(snapshot, file, actor); check();
          if (digest(current) !== snapshot.source.documentHash) throw new Error("Member task document changed; refresh before creating a task.");
          const liveDoc = this.documentSnapshot(path, current);
          assertCanEdit(liveDoc, actor); this.assertAccess("edit", path, { doc: this.accessDoc(liveDoc), actor }); return prepare(current);
        });
        else {
          check(); this.assertAccess("create", path, { actor });
          if (this.app.vault.getAbstractFileByPath(path)) throw new Error("Member task note appeared; retry without replacing it.");
          await this.app.vault.create(path, prepare(this.personalDocument(member)));
        }
      });
      await this.audit({ action: source ? "accept-candidate-completed" : "create-task-completed", actor, taskId: id, intent, path });
      await this.scan();
      if (Array.isArray(data.related) && data.related.length) await this.syncSymmetricRelated(id, actor, data.related, []);
      return this.get(id);
    });
  }
  // What the canonical property writer needs to know about a note: its path, Split Explorer's section and the section
  // its location gives (Identity's extension knows both; unknown without it).
  propertyOptions(path) {
    const extension = this.plugin.extension; let section = null, location = null;
    try { section = extension?.sectionOf?.(path) ?? null; location = extension?.locationOf?.(path) ?? null; } catch { section = null; location = null; }
    return { path, section, location };
  }
  assertActor(actor) { this.assertWrite(); if (this.actor !== actor) throw new Error("Identity changed before the workspace write."); }
  assertEditorClean(path, expectedHash) {
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
      const view = leaf.view;
      if (view.file?.path === path && view.editor?.getValue) {
        const text = view.editor.getValue().replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
        if (digest(text) !== expectedHash) throw new Error("The source editor has unsaved or newer text. Save it and refresh before a board/API edit.");
      }
    }
  }
  assertSourceEditor(record, file = this.app.vault.getAbstractFileByPath(record.source.path), actor = this.actor) {
    this.assertActor(actor);
    if (!(file instanceof TFile) || file.path !== record.source.path || this.app.vault.getAbstractFileByPath(record.source.path) !== file || !this.allowedSource(file.path)) throw new Error("Source moved, was replaced, or left the watched scope. Refresh before writing.");
    this.plugin.validateNotePath(file.path);
    // A quarantined note shows its last good records, so nothing is written into it until it indexes again.
    const quarantined = this.quarantine.get(file.path);
    if (quarantined) throw new Error(t("Orbit cannot index {path}, so it is not edited from here until the note is repaired: {error}", { path: file.path, error: quarantined.message }));
    this.assertEditorClean(record.source.path, record.source.editorHash || record.source.documentHash);
  }
  async writeManaged(record, patch, action = "task-update", actor = this.actor, beforeWrite = () => {}) {
    this.assertWrite(); await this.readyAccess(); validateTaskPatch(patch); patch = clone(patch); this.assertSourceEditor(record);
    const writer = this.actor; assertCanEdit(record, writer, patch);
    if (patch.status === "done" && record.source.checkStatus !== "done" && primaryText(record).includes("🔁")) throw new Error("Recurring task notes cannot be completed through Board or Bases. Use an inline Tasks task for recurrence; Orbit does not clone task-note identities.");
    const file = this.app.vault.getAbstractFileByPath(record.source.path);
    if (!(file instanceof TFile) || !this.allowedSource(file.path)) throw new Error("Task source is missing or excluded.");
    this.assertAccess("edit", file.path, { doc: this.accessDoc(this.documents.get(file.path)), actor: writer });
    // An intent names the task and the patch; the values before it are in the task's earlier records.
    const intent = await this.audit({ action: `${action}-intent`, actor, taskId: record.id, patch, path: file.path });
    const runProcess = () => this.app.vault.process(file, raw => {
      this.assertSourceEditor(record, file, writer); beforeWrite();
      if (digest(raw) !== record.source.documentHash) throw new Error("Task note changed; refresh before writing.");
      const liveDoc = this.documentSnapshot(file.path, raw);
      this.assertAccess("edit", file.path, { doc: this.accessDoc(liveDoc), actor: writer });
      const live = scanMarkdown(file.path, raw, parseYaml, this.members()).find(item => item.id === record.id);
      if (!live?.source.managed) throw new Error("Task identity changed.");
      assertCanEdit(live, writer, patch); this.validateRelations(record.id, { ...live.values, ...patch }, live.values);
      if (live.source.personal) {
        assertCanEdit(liveDoc, writer);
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
      return patchProperties(updated, changes, this.propertyOptions(file.path));
    });
    await (record.source?.personal ? this.queueEdit(file.path, runProcess) : runProcess());
    await this.audit({ action: `${action}-completed`, actor, taskId: record.id, intent, path: file.path });
  }
  async syncSymmetricRelated(id, actor, added = [], removed = []) {
    for (const otherId of removed) {
      if (!otherId || otherId === id) continue;
      const other = this.get(otherId);
      const list = Array.isArray(other?.values?.related) ? other.values.related : [];
      if (!(other?.source?.managed || other?.source?.documentTask) || !list.includes(id) || this.quarantine.has(other.source.path)) continue;
      const nextList = list.filter(item => item !== id);
      try {
        if (!canEdit(other, actor, { related: nextList })) continue;
        this.assertSourceEditor(other);
        this.assertAccess("edit", other.source.path, { doc: this.accessDoc(this.documents.get(other.source.path)), actor });
        await this._updateTask(otherId, { related: nextList }, { expectedHeads: other.heads, skipSymmetricRelated: true });
      } catch { /* Do not block healthy local cleanup on read-only, quarantined, or unsaved peers. */ }
    }
    for (const otherId of added) {
      if (!otherId || otherId === id) continue;
      const other = this.get(otherId);
      const list = Array.isArray(other?.values?.related) ? other.values.related : [];
      if (!(other?.source?.managed || other?.source?.documentTask) || list.includes(id) || this.quarantine.has(other.source.path)) continue;
      const nextList = [...list, id];
      try {
        if (!canEdit(other, actor, { related: nextList })) continue;
        this.assertSourceEditor(other);
        this.assertAccess("edit", other.source.path, { doc: this.accessDoc(this.documents.get(other.source.path)), actor });
        await this._updateTask(otherId, { related: nextList }, { expectedHeads: other.heads, skipSymmetricRelated: true });
      } catch { /* Uneditable or quarantined peer keeps one-sided relation safely. */ }
    }
  }
  updateTask(id, patch, options = {}) { return this.enqueue(() => this._updateTask(id, patch, options)); }
  async _updateTask(id, patch, options = {}) {
    this.assertWrite(); await this.readyAccess(); validateTaskPatch(patch); patch = clone(patch); const actor = this.actor;
    options.beforeWrite?.();
    let record = this.get(id); if (!record) throw new Error("Native task not found; refresh the watched folders.");
    // For personal task files, pick up non-conflicting sibling block or comment-projection writes since the last scan
    // so only edits to this task block (or file header permissions) trigger head conflicts.
    if (record.source?.personal) {
      const file = this.app.vault.getAbstractFileByPath(record.source.path);
      if (file instanceof TFile && this.allowedSource(file.path) && digest(await this.app.vault.read(file)) !== record.source.documentHash) {
        await this.scan();
        record = this.get(id);
        if (!record) throw new Error("Native task not found; refresh the watched folders.");
      }
    }
    if (patch.links !== undefined && !record.source.personal) throw new Error("Only tasks in member task notes can link several documents.");
    if (patch.mentions !== undefined && !record.source.personal) throw new Error("Only tasks in member task notes can link mentions.");
    if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before source edits.");
    this.assertSourceEditor(record); assertCanEdit(record, actor, patch);
    this.assertAccess("edit", record.source.path, { doc: this.accessDoc(this.documents.get(record.source.path)), actor });
    if (options.expectedHeads && JSON.stringify(options.expectedHeads) !== JSON.stringify(record.heads)) throw new Error("Task changed after display; review before saving.");
    this.validateRelations(id, { ...record.values, ...patch }, record.values);
    const prevStored = Array.isArray(record.values.related) ? record.values.related : [];
    const prevUnion = Array.isArray(record.relatedIds) ? record.relatedIds : [];
    const hasRelated = Object.prototype.hasOwnProperty.call(patch, "related");
    const nextRelated = hasRelated && Array.isArray(patch.related) ? patch.related : [];
    const relatedOnlyNoop = hasRelated && !options.beforeWrite && Object.keys(patch).length === 1 && stable(prevStored) === stable(nextRelated);
    if (!relatedOnlyNoop) {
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
          return this._toggleTask(id, options.expectedHeads || record.heads, options);
        }
        if (patch.note !== undefined && patch.note !== record.source.path) throw new Error("Inline task source paths cannot be changed by a task patch.");
        const changed = Object.keys(patch).filter(key => JSON.stringify(patch[key]) !== JSON.stringify(record.values[key]));
        if (changed.some(key => !["title", "status", "assignee", "assignees", "note"].includes(key))) throw new Error("Inline tasks support title, status and people. Use a task note for advanced properties.");
        const file = this.app.vault.getAbstractFileByPath(record.source.path);
        if (!(file instanceof TFile) || !this.allowedSource(file.path)) throw new Error("Source is outside the watched scope or missing.");
        const intent = await this.audit({ action: "source-edit-intent", actor, taskId: id, patch, path: file.path });
        await this.app.vault.process(file, raw => {
          this.assertSourceEditor(record, file, actor); options.beforeWrite?.();
          if (digest(raw) !== record.source.documentHash) throw new Error("Source document changed. Refresh before editing.");
          this.assertAccess("edit", file.path, { doc: this.accessDoc(this.documentSnapshot(file.path, raw)), actor });
          const live = scanMarkdown(file.path, raw, parseYaml, this.members()).find(item => item.id === id);
          assertCanEdit(live, actor, patch); this.validateRelations(id, { ...live.values, ...patch }, live.values);
          return patchBlock(raw, record, patch, false, this.members());
        });
        await this.audit({ action: "source-edit-completed", actor, taskId: id, intent, path: file.path });
      }
      await this.scan();
    }
    if (hasRelated && !options.skipSymmetricRelated) {
      const added = nextRelated.filter(otherId => !prevStored.includes(otherId));
      const removed = [...new Set([...prevStored, ...prevUnion])].filter(otherId => !nextRelated.includes(otherId));
      await this.syncSymmetricRelated(id, actor, added, removed);
    }
    return this.get(id);
  }
  computeTasksApiToggle(record, raw, tasks, status) {
    const members = this.members();
    const lines = raw.split(/\r?\n/), actual = lines.slice(record.source.line, record.source.endLine + 1).join("\n");
    if (digest(raw) !== record.source.documentHash || actual !== record.source.text) throw new Error("Source changed before Tasks API toggle.");
    assertCanEdit(scanMarkdown(record.source.path, raw, parseYaml, members).find(item => item.id === record.id), this.actor, { status });
    const stableText = patchBlock(raw, record, {}, false, members), stableLines = stableText.split(/\r?\n/);
    const targetLine = stableLines[record.source.line] || "";
    const quotePrefix = /^((?:[ \t]*>[ \t]?)+)/.exec(targetLine)?.[1] || "";
    const plainLine = targetLine.slice(quotePrefix.length);
    const result = tasks.executeToggleTaskDoneCommand(plainLine, record.source.path);
    if (typeof result !== "string" || !result.trim()) throw new Error("Tasks returned no editable Markdown.");
    if (result.trimEnd() === plainLine.trimEnd()) throw new Error("Tasks could not toggle this task.");
    const stripQuote = line => quotePrefix && line.startsWith(quotePrefix) ? line.slice(quotePrefix.length) : line.replace(/^(?:[ \t]*>[ \t]?)+/, "");
    const output = result.split(/\r?\n/).map(line => quotePrefix ? stripQuote(line) : line);
    const rows = output.map((line, index) => /^\s*(?:[-*+]|\d+[.)])\s+\[[^\]]\]/.test(line) ? index : -1).filter(index => index >= 0);
    const completed = rows.filter(index => /^\s*(?:[-*+]|\d+[.)])\s+\[[xX]\]/.test(output[index]));
    const original = rows.length === 1 ? rows[0] : status === "done" && completed.length === 1 ? completed[0] : -1;
    if (original < 0) throw new Error("Tasks returned ambiguous recurring identities; review the task in its source.");
    if (rows.length > 1 && record.source.endLine !== record.source.line) throw new Error("Complete recurring tasks with continuation text in Tasks directly; Orbit will not guess which occurrence owns those lines.");
    const anchorOf = line => /\s+\^([\w-]+)\s*$/.exec(line)?.[1];
    const originalAnchor = anchorOf(plainLine);
    for (const index of rows) {
      const nextId = index === original ? record.id : newId();
      const returnedAnchor = anchorOf(output[index]);
      const anchor = index === original ? originalAnchor || returnedAnchor
        : returnedAnchor && returnedAnchor !== originalAnchor ? returnedAnchor : `orbit-${nextId}`;
      const text = output[index].replace(/\s*<!--\s*orbit-(?:id:[0-9a-f-]{36}|status:[a-z-]+)\s*-->/g, "").replace(/\s+\^[\w-]+\s*$/, "").trimEnd();
      output[index] = `${text}${anchor === `orbit-${nextId}` ? "" : ` <!-- orbit-id:${nextId} -->`}${anchor ? ` ^${anchor}` : ""}`;
    }
    const prefixed = quotePrefix ? output.map(line => line ? `${quotePrefix}${line}` : quotePrefix.trimEnd()) : output;
    stableLines.splice(record.source.line, 1, ...prefixed);
    return stableLines.join(raw.includes("\r\n") ? "\r\n" : "\n");
  }
  toggleTask(id, expectedHeads, options = {}) { return this.enqueue(() => this._toggleTask(id, expectedHeads, options)); }
  async _toggleTask(id, expectedHeads, options = {}) {
    await this.readyAccess();
    const actor = this.actor; options.beforeWrite?.();
    let record = this.get(id); if (!record) throw new Error("Refresh the source task first.");
    if (record.source?.personal) {
      const file = this.app.vault.getAbstractFileByPath(record.source.path);
      if (file instanceof TFile && this.allowedSource(file.path) && digest(await this.app.vault.read(file)) !== record.source.documentHash) {
        await this.scan();
        record = this.get(id);
        if (!record) throw new Error("Refresh the source task first.");
      }
    }
    if (!Array.isArray(expectedHeads) || JSON.stringify(record.heads) !== JSON.stringify(expectedHeads)) throw new Error("Query the task, then provide current expectedHeads before toggling.");
    if (record.source.checkbox === null && !record.source.documentTask) throw new Error("Accept this candidate as a task first.");
    const status = record.values.status === "done" ? "todo" : "done";
    if (record.source.managed || record.source.documentTask) return this._updateTask(id, { status }, { ...options, expectedHeads });
    this.assertWrite(); this.assertSourceEditor(record); assertCanEdit(record, actor, { status });
    this.assertAccess("edit", record.source.path, { doc: this.accessDoc(this.documents.get(record.source.path)), actor });
    if (this.diagnostics.length || JSON.stringify(record.heads) !== JSON.stringify(expectedHeads)) throw new Error("Source changed or has diagnostics; refresh before toggling.");
    const tasks = this.app.plugins?.plugins?.["obsidian-tasks-plugin"]?.apiV1;
    if (typeof tasks?.executeToggleTaskDoneCommand !== "function") {
      if (primaryText(record).includes("🔁")) throw new Error("Enable Tasks 7.2+ or toggle this recurring task in its source; Orbit will not approximate recurrence.");
      return this._updateTask(id, { status }, { ...options, expectedHeads, nativeToggle: true });
    }
    const file = this.app.vault.getAbstractFileByPath(record.source.path);
    if (!(file instanceof TFile) || !this.allowedSource(file.path)) throw new Error("Source left the watched scope.");
    // Run and validate Tasks API output before writing the intent record so failed/ambiguous toggles leave no intent.
    const initialRaw = await this.app.vault.read(file);
    this.assertSourceEditor(record, file, actor);
    this.assertAccess("edit", file.path, { doc: this.accessDoc(this.documentSnapshot(file.path, initialRaw)), actor });
    const prepared = this.computeTasksApiToggle(record, initialRaw, tasks, status);
    const intent = await this.audit({ action: "tasks-api-toggle-intent", actor, taskId: id, patch: { status }, path: file.path });
    await this.app.vault.process(file, raw => {
      this.assertSourceEditor(record, file, actor); options.beforeWrite?.();
      if (this.app.plugins?.plugins?.["obsidian-tasks-plugin"]?.apiV1 !== tasks) throw new Error("Tasks provider changed; retry after refreshing.");
      if (digest(raw) !== record.source.documentHash) throw new Error("Source changed before Tasks API toggle.");
      this.assertAccess("edit", file.path, { doc: this.accessDoc(this.documentSnapshot(file.path, raw)), actor });
      return prepared;
    });
    await this.audit({ action: "tasks-api-toggle-completed", actor, taskId: id, intent, path: file.path });
    await this.scan(); return this.get(id);
  }
  pinTask(id, options = {}) {
    return this.enqueue(async () => {
      const { expectedHeads } = options;
      const actor = this.actor; this.assertWrite(); await this.readyAccess();
      if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before linking source tasks.");
      const record = this.get(id); if (!record) throw new Error("Task is no longer indexed.");
      if (expectedHeads && JSON.stringify(record.heads) !== JSON.stringify(expectedHeads)) throw new Error("Source changed before pinning. Review the current revision.");
      if (record.source.stable) return record;
      this.assertWrite(); this.assertSourceEditor(record); assertCanEdit(record, actor);
      const file = this.app.vault.getAbstractFileByPath(record.source.path);
      if (!(file instanceof TFile) || !this.allowedSource(file.path) || this.diagnostics.length) throw new Error("Source cannot be pinned safely.");
      this.assertAccess("edit", file.path, { doc: this.accessDoc(this.documents.get(file.path)), actor });
      const intent = await this.audit({ action: "pin-source-intent", actor, taskId: id, path: file.path });
      let pinnedHash;
      await this.app.vault.process(file, raw => {
        this.assertSourceEditor(record, file, actor);
        if (digest(raw) !== record.source.documentHash) throw new Error("Source document changed. Refresh before linking.");
        this.assertAccess("edit", file.path, { doc: this.accessDoc(this.documentSnapshot(file.path, raw)), actor });
        assertCanEdit(scanMarkdown(file.path, raw, parseYaml, this.members()).find(item => item.id === id), actor);
        const next = record.source.structure === "document" ? patchProperties(raw, { orbit_document_id: record.id }, this.propertyOptions(file.path)) : patchBlock(raw, record, {}, false, this.members());
        pinnedHash = digest(next); return next;
      });
      await this.audit({ action: "pin-source-completed", actor, taskId: id, intent, path: file.path });
      await this.scan();
      const pinned = this.get(id);
      if (!pinned || pinned.source.documentHash !== pinnedHash) throw new Error("Source changed after pinning. Review it before linking.");
      return pinned;
    });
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
      const notes = [...this.records.values()].filter(record => record.source?.personal).map(record => [record.id, digest(record.source.text)]);
      const signature = JSON.stringify([actor, [...byTask], notes]);
      if (signature === this.discussionSignature) return;
      this.projectedComments ||= new Map(); let complete = true;
      for (const [id, heads] of byTask) {
        const task = this.records.get(id);
        if (!task?.source.personal || !canEdit(task, actor, { admin: false })) continue;
        if (this.projectedComments.get(id) === JSON.stringify([actor, heads, digest(task.source.text)])) continue;
        try { const after = await this.syncTaskComments(id); this.projectedComments.set(id, JSON.stringify([actor, heads, after?.source?.text ? digest(after.source.text) : ""])); }
        catch { complete = false; }
      }
      if (complete) this.discussionSignature = signature;
    })().finally(() => { this.syncingDiscussions = null; });
    return this.syncingDiscussions;
  }
  syncTaskComments(taskId) {
    const actor = this.actor;
    return this.enqueue(async () => { await this.readyAccess(); for (let attempt = 0; ; attempt++) {
      this.assertActor(actor);
      const record = this.get(taskId) || this.plugin.journal.get("task", taskId);
      if (!record) throw new Error("Task is no longer indexed.");
      if (!record.source?.personal) return record; // Legacy/inline comments stay in the journal; never rewrite their source.
      if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before projecting comments.");
      const file = this.app.vault.getAbstractFileByPath(record.source.path);
      // A synced edit can land before the debounced scan; refresh the index once instead of failing a fresh post.
      if (!attempt && file instanceof TFile && this.allowedSource(file.path) && digest(await this.app.vault.read(file)) !== record.source.documentHash) { await this.scan(); continue; }
      this.assertSourceEditor(record, file, actor); assertCanEdit(record, actor);
      this.assertAccess("edit", file.path, { doc: this.accessDoc(this.documents.get(file.path)), actor });
      const changed = await this.queueEdit(file.path, async () => {
        const raw = await this.app.vault.read(file);
        if (digest(raw) !== record.source.documentHash) throw new Error("Task document changed; refresh before projecting comments.");
        if (syncComments(raw, taskId, this.plugin.journal.list("comment")) === raw) return false;
        await this.app.vault.process(file, current => {
          this.assertSourceEditor(record, file, actor);
          if (digest(current) !== record.source.documentHash) throw new Error("Task document changed; refresh before projecting comments.");
          const liveDoc = this.documentSnapshot(file.path, current);
          this.assertAccess("edit", file.path, { doc: this.accessDoc(liveDoc), actor });
          const live = scanMarkdown(file.path, current, parseYaml, this.members()).find(item => item.id === taskId);
          assertCanEdit(live, actor); assertCanEdit(liveDoc, actor);
          const next = syncComments(current, taskId, this.plugin.journal.list("comment"));
          if (Buffer.byteLength(next, "utf8") > this.scope.maxFileBytes) throw new Error("Member task note exceeds 1 MiB.");
          scanMarkdown(file.path, next, parseYaml, this.members()); return next;
        });
        return true;
      });
      if (!changed) return record;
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
  // Whether one task of a member file needs the repair: its stored paths moved, its related IDs went stale, or its parent was renamed.
  needsRepair(data, text, path, title, preserved = null) { return Boolean(this.staleRelations(data, this.metaHints(text, path), preserved)) || staleParentLabel(text, title); }
  async repairRelations() {
    const actor = this.actor;
    if (this.disposed || !validLogin(actor)) return;
    await this.scan();
    return this.enqueue(async () => {
      try { this.assertActor(actor); } catch { return; }
      await this.readyAccess();
      if (this.diagnostics.length) return;
      const files = new Map(), title = id => this.records.get(id)?.values.title, preserved = this.quarantinedPersistedIds();
      for (const record of this.records.values()) {
        if (!record.source?.personal || this.documents.get(record.source.path)?.values.owner !== actor || !canEdit(record, actor, { admin: false })) continue;
        if (!this.needsRepair(record.values, record.source.text, record.source.path, title(record.values.parentId), preserved)) continue;
        if (!files.has(record.source.path)) files.set(record.source.path, []);
        files.get(record.source.path).push(record.id);
      }
      let wrote = false;
      for (const [path, ids] of files) {
        const record = this.records.get(ids[0]);
        try {
          const file = this.app.vault.getAbstractFileByPath(path);
          this.assertSourceEditor(record, file, actor);
          this.assertAccess("edit", path, { doc: this.accessDoc(this.documents.get(path)), actor });
          await this.queueEdit(path, () => this.app.vault.process(file, raw => {
            this.assertSourceEditor(record, file, actor);
            if (digest(raw) !== record.source.documentHash) throw new Error("Member task note changed; the next run repairs it.");
            const liveDoc = this.documentSnapshot(path, raw);
            assertCanEdit(liveDoc, actor); this.assertAccess("edit", path, { doc: this.accessDoc(liveDoc), actor });
            let next = raw;
            for (const id of ids) {
              const task = parsePersonalTasks(next)?.tasks.find(item => item.data.id === id);
              if (!task || !this.needsRepair(task.data, task.text, path, title(task.data.parentId), preserved)) continue;
              const patch = this.staleRelations(task.data, this.metaHints(task.text, path), preserved) || {};
              next = updatePersonalTask(next, id, patch, this.taskContext(path, { ...task.data, ...patch }));
            }
            if (Buffer.byteLength(next, "utf8") > this.scope.maxFileBytes) throw new Error("Member task note exceeds 1 MiB.");
            scanMarkdown(path, next, parseYaml, this.members());
            wrote ||= next !== raw;
            return next;
          }));
        } catch { /* Board shows the current paths meanwhile; the task's next write stores them. */ }
      }
      if (wrote) await this.scan();
    }).then(() => this.tidyTaskFiles());
  }
  quarantinedDuplicatePages(actor, live) {
    const folder = live.slice(0, live.lastIndexOf("/") + 1);
    return [...this.quarantine.entries()]
      .filter(([p, q]) => q.stage === "duplicate-id" && isRolledTaskPath(p) && p.startsWith(folder) && !p.slice(folder.length).includes("/"))
      .map(([p]) => p);
  }
  async healRolledDuplicates(actor, live) {
    const pages = this.quarantinedDuplicatePages(actor, live);
    if (!pages.length) return 0;
    await this.readyAccess();
    const vault = this.app.vault, liveFile = vault.getAbstractFileByPath(live);
    if (!(liveFile instanceof TFile) || !this.allowedSource(live)) return 0;
    const liveRec = [...this.records.values()].find(r => r.source.path === live);
    if (liveRec) this.assertSourceEditor(liveRec, liveFile, actor);
    const rawLive = await vault.read(liveFile), liveParsed = parsePersonalTasks(rawLive);
    if (!liveParsed || this.documentSnapshot(live, rawLive).values.owner !== actor) return 0;
    const liveData = new Map(liveParsed.tasks.map(task => [task.data.id, task.data]));
    let healed = 0;
    for (const page of pages) {
      const pageFile = vault.getAbstractFileByPath(page);
      if (!(pageFile instanceof TFile) || !this.allowedSource(page)) continue;
      try {
        this.assertActor(actor);
        if (pageFile.path !== page || vault.getAbstractFileByPath(page) !== pageFile || !this.allowedSource(page)) continue;
        this.plugin.validateNotePath(page);
        const rawPage = await vault.read(pageFile), snap = this.documentSnapshot(page, rawPage);
        if (snap.values.owner !== actor) continue;
        assertCanEdit(snap, actor); this.assertAccess("edit", page, { doc: this.accessDoc(snap), actor });
        this.assertEditorClean(page, snap.source.editorHash || snap.source.documentHash);
        const parsed = parsePersonalTasks(rawPage);
        if (!parsed) continue;
        const dupIds = parsed.tasks.filter(t => liveData.has(t.data.id) && stable(liveData.get(t.data.id)) === stable(t.data)).map(t => t.data.id);
        if (!dupIds.length) continue;
        const nextPage = removeBlocks(rawPage, dupIds).raw;
        if (Buffer.byteLength(nextPage, "utf8") > this.scope.maxFileBytes) continue;
        scanMarkdown(page, nextPage, parseYaml, this.members());
        await this.queueEdit(page, () => vault.process(pageFile, current => {
          this.assertActor(actor);
          this.assertAccess("edit", page, { doc: this.accessDoc(this.documentSnapshot(page, current)), actor });
          if (digest(current) !== digest(rawPage)) throw new Error("Rolled task note changed during duplicate cleanup.");
          return nextPage;
        }));
        await this.audit({ action: "tasks-deduplicated", actor, ids: dupIds, path: page, live });
        healed += dupIds.length;
        await this.scan();
      } catch { /* Divergent or busy file stays quarantined for review. */ }
    }
    return healed;
  }
  async tidyTaskFiles({ now = Date.now() } = {}) {
    if (this.tidying) return this.tidying;
    this.tidying = (async () => {
      const actor = this.actor;
      // After a pass that could not run (the sync was busy, paused or offline, or a write failed) the next slots wait.
      if (this.disposed || !validLogin(actor) || this.diagnostics.length || Date.now() < (this.tidyAfter || 0)) return null;
      const span = this.plugin.logger?.span?.("tasks.rollover");
      const result = { returned: 0, rolled: 0, pages: [], failed: 0, skipped: "" };
      let deduplicated = 0;
      try {
        const live = this.ownTaskFile(actor);
        if (!live) { result.skipped = "no-task-file"; return result; }
        const back = this.returnPlan(actor, live);
        const dupPages = this.quarantinedDuplicatePages(actor, live);
        const due = !back.size ? await this.rollDue(actor, live, now) : false;
        if (!back.size && !due && !dupPages.length) { result.skipped = "nothing-due"; return result; }
        // A pass with nothing to move is spent without touching the sync.
        if (!back.size && !dupPages.length && !(await this.rollPlan(actor, live, now)).size) { await this.markRolled(actor, now); result.skipped = "nothing-eligible"; return result; }
        const sync = await this.quietSync();
        if (!sync.ok) { result.skipped = sync.reason; this.tidyAfter = Date.now() + ROLL_RETRY_MS; return result; }
        try {
          await this.scan(); // The cycle may have pulled changes.
          await this.enqueue(async () => {
            this.assertActor(actor);
            if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before moving tasks.");
            deduplicated += await this.healRolledDuplicates(actor, live);
            // Each move starts from a fresh index (the one before it changed both notes) and stands alone: a page that
            // cannot be written keeps its tasks where they are and stops no other page.
            const move = async (from, to, ids, action) => {
              try { await this.moveTaskBlocks(actor, from, to, ids, action); await this.scan(); return true; }
              catch (error) { result.failed++; this.plugin.logger?.warn?.("tasks.rollover-failed", { path: to, error: error?.name || "Error" }); await this.scan(); return false; }
            };
            for (const [page, ids] of this.returnPlan(actor, live)) if (await move(page, live, ids, "tasks-returned")) result.returned += ids.length;
            if (!await this.rollDue(actor, live, now)) return;
            const plan = await this.rollPlan(actor, live, now);
            await this.markRolled(actor, now);
            for (const [page, ids] of plan) if (await move(live, page, ids, "tasks-rolled")) { result.rolled += ids.length; result.pages.push(page); }
          });
          if (result.failed) this.tidyAfter = Date.now() + ROLL_RETRY_MS;
          await this.scan();
        } finally { await sync.release(); }
        return result;
      } catch (error) {
        result.skipped = "failed"; this.tidyAfter = Date.now() + ROLL_RETRY_MS;
        this.plugin.logger?.warn?.("tasks.rollover-failed", { error: error?.name || "Error" });
        return result;
      } finally { span?.end({ returned: result.returned, rolled: result.rolled, deduplicated, pages: result.pages.length, failed: result.failed, skipped: result.skipped }); }
    })().finally(() => { this.tidying = null; });
    return this.tidying;
  }
  // The live task file that `actor` owns, when the index holds exactly one.
  ownTaskFile(actor) {
    const paths = [...this.documents].filter(([path, doc]) => isLiveTaskPath(path) && doc.values.owner === actor && !this.quarantine.has(path)).map(([path]) => path);
    return paths.length === 1 ? paths[0] : "";
  }
  // Open tasks in the period pages beside `live` that `actor` owns, along with their full ancestor/descendant subtrees
  // inside those period pages (parents before subtasks): Map of page → task IDs.
  returnPlan(actor, live) {
    const folder = live.slice(0, live.lastIndexOf("/") + 1), plan = new Map();
    const rolled = [...this.records.values()].filter(record => {
      const path = record.source?.path;
      return Boolean(record.source?.personal && isRolledTaskPath(path) && path.startsWith(folder)
        && !path.slice(folder.length).includes("/") && this.documents.get(path)?.values.owner === actor && !this.quarantine.has(path));
    });
    if (!rolled.length) return plan;
    const byId = new Map(rolled.map(record => [record.id, record])), children = new Map();
    for (const record of rolled) {
      const parentId = record.values.parentId;
      if (parentId && byId.has(parentId)) {
        if (!children.has(parentId)) children.set(parentId, []);
        children.get(parentId).push(record);
      }
    }
    const roots = new Set();
    for (const record of rolled) {
      if (["done", "canceled"].includes(record.values.status)) continue;
      let root = record;
      const seen = new Set([root.id]);
      while (root.values.parentId && byId.has(root.values.parentId) && !seen.has(root.values.parentId)) {
        seen.add(root.values.parentId);
        root = byId.get(root.values.parentId);
      }
      roots.add(root.id);
    }
    const added = new Set();
    for (const rootId of roots) {
      const stack = [byId.get(rootId)];
      while (stack.length) {
        const current = stack.pop();
        if (!current || added.has(current.id)) continue;
        added.add(current.id);
        const path = current.source.path;
        if (!plan.has(path)) plan.set(path, []);
        plan.get(path).push(current.id);
        for (const child of [...(children.get(current.id) || [])].reverse()) stack.push(child);
      }
    }
    return plan;
  }
  // When each task of `records` last changed (ms; 0 when nothing says): its own stamps, a rank that is a timestamp, and
  // the newest history record that names it.
  async changeTimes(records) {
    let touched = new Map();
    try { touched = await this.historyStore.touched(records.map(record => record.id)); } catch { touched = new Map(); }
    const time = value => { const at = Date.parse(value || ""); return Number.isFinite(at) ? at : 0; };
    return new Map(records.map(record => {
      const rank = Number(record.values.rank), ranked = Number.isFinite(rank) && Math.abs(rank) >= 1e11 ? Math.abs(rank) : 0;
      return [record.id, Math.max(time(record.values.updatedAt), time(record.values.createdAt), ranked, time(touched.get(record.id)))];
    }));
  }
  // Whether a rollover pass is due: not within ROLL_EVERY_MS of the last one on this device, and the live file is large
  // or holds closed tasks that are long stale.
  async rollDue(actor, live, now) {
    if (now - (await this.rolledAt(actor)) < ROLL_EVERY_MS) return false;
    if ((this.app.vault.getAbstractFileByPath(live)?.stat?.size || 0) > ROLL_BYTES) return true;
    const closed = [...this.records.values()].filter(record => record.source.path === live && record.source.personal && ["done", "canceled"].includes(record.values.status));
    if (!closed.length) return false;
    const times = await this.changeTimes(closed);
    return closed.some(record => times.get(record.id) > 0 && times.get(record.id) < now - ROLL_STALE_MS);
  }
  // This device's time of the last rollover pass per member (a device-local file).
  async rolledAt(actor) {
    if (!this.rollTimes) {
      this.rollTimes = {};
      try { const adapter = this.app.vault.adapter, path = this.localFile("rollover.json"); if (await adapter.exists(path)) { const stored = JSON.parse(await adapter.read(path)); if (stored?.schema === 1 && stored.last && typeof stored.last === "object") this.rollTimes = stored.last; } }
      catch { this.rollTimes = {}; }
    }
    return Number(this.rollTimes[actor]) || 0;
  }
  async markRolled(actor, now) {
    await this.rolledAt(actor); this.rollTimes[actor] = now;
    try {
      const adapter = this.app.vault.adapter, path = this.localFile("rollover.json"), folder = path.slice(0, path.lastIndexOf("/"));
      if (typeof adapter.mkdir === "function" && !await adapter.exists(folder)) await adapter.mkdir(folder);
      await adapter.write(path, `${JSON.stringify({ schema: 1, last: this.rollTimes })}\n`);
    } catch { /* The time in memory holds for this session. */ }
  }
  // The block IDs (orbit-<id>) of `path` that other notes link or embed, and that Orbit's own Canvas exports show as
  // file cards, or null when Obsidian's link index or a canvas cannot say.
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
  // The closed subtrees of `live` that may move now: Map of period page → task IDs (parents before their subtasks).
  async rollPlan(actor, live, now) {
    const plan = new Map(), linked = await this.linkedBlocks(live);
    if (!linked) return plan;
    const all = [...this.records.values()], own = all.filter(record => record.source.path === live && record.source.personal);
    const times = await this.changeTimes(own), children = new Map(), byId = new Map(all.map(record => [record.id, record]));
    for (const record of all) { const parent = record.values?.parentId; if (parent) { if (!children.has(parent)) children.set(parent, []); children.get(parent).push(record); } }
    const settled = record => record.source.path === live && record.source.personal === true && ["done", "canceled"].includes(record.values.status)
      && times.get(record.id) > 0 && times.get(record.id) < now - ROLL_AGE_MS && !linked.has(record.source.blockId) && canEdit(record, actor, { admin: false });
    // A task moves only with its whole subtree: every subtask, however deep, is settled and in the same file.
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
    // Nothing that stays may wait for a task that leaves: such a task stays, and so do the tasks above it.
    for (let again = true; again;) {
      again = false;
      for (const record of all) {
        if (moving.has(record.id)) continue;
        for (const id of Array.isArray(record.values?.blockedBy) ? record.values.blockedBy : []) {
          for (let up = byId.get(id); up && moving.has(up.id); up = byId.get(up.values.parentId)) { moving.delete(up.id); again = true; }
        }
      }
    }
    // Each subtree goes to the page of its newest change, so its tasks keep linking each other inside one note.
    const order = own.filter(record => moving.has(record.id));
    for (const root of order.filter(record => !moving.has(record.values.parentId))) {
      const ids = [], stack = [root]; let newest = 0;
      while (stack.length) { const record = stack.pop(); ids.push(record.id); newest = Math.max(newest, times.get(record.id)); stack.push(...(children.get(record.id) || []).filter(child => moving.has(child.id)).reverse()); }
      const page = rolledTaskPath(live, newest);
      if (!plan.has(page)) plan.set(page, []);
      plan.get(page).push(...ids);
    }
    return plan;
  }
  // Orbit Sync at rest for a move between two task files: { ok, reason, release }. With Orbit Sync syncing this device,
  // a cycle runs first and must end with nothing left to pull; the sync is then paused until release() (at most
  // ROLL_PAUSE_MS, should this session end first). A pause that someone else holds is theirs: nothing moves under it.
  async quietSync() {
    const sync = this.syncApi(), none = { ok: true, reason: "", release: async () => {} };
    if (!sync) return none;
    const status = () => { try { return sync.status() || {}; } catch { return {}; } };
    if (status().paused) return { ok: false, reason: "sync-paused", release: async () => {} };
    if (["off", "unsupported"].includes(status().state)) return none; // Obsidian Git, or no sync at all, syncs this device.
    try { if (typeof sync.syncNow === "function") await sync.syncNow(); } catch { return { ok: false, reason: "sync-failed", release: async () => {} }; }
    const after = status();
    if (after.state !== "synced" || after.behind || after.paused) return { ok: false, reason: "sync-not-settled", release: async () => {} };
    try { await sync.pause(ROLL_PAUSE_MS); } catch { return { ok: false, reason: "sync-failed", release: async () => {} }; }
    if (!status().paused) return { ok: false, reason: "sync-failed", release: async () => {} };
    return { ok: true, reason: "", release: async () => { try { await sync.resume(); } catch (error) { this.plugin.logger?.warn?.("tasks.rollover-resume-failed", { error: error?.name || "Error" }); } } };
  }
  // A period page of `member`: the same front matter and region as the live file, under the page's own name.
  rolledDocument(member, path, eol) {
    const fm = { added: localDate(), updated: localDate(), Author: [], orbit_kind: "personal-tasks", orbit_owner: member, orbit_member: member };
    return `${serialize(fm)}\n${MANAGED_NOTICE}\n\n# ${rolledTitle(path)}\n\n${emptyRegion("\n")}`.replace(/\r?\n/g, eol);
  }
  // Moves the blocks of `ids` from one of `actor`'s task files to another (created when it is a missing period page),
  // then records the move once. Runs inside enqueue, on a fresh index.
  async moveTaskBlocks(actor, from, to, ids, action) {
    this.assertActor(actor); await this.readyAccess();
    if (!ids.length) return;
    const vault = this.app.vault, fromFile = vault.getAbstractFileByPath(from), toFile = vault.getAbstractFileByPath(to);
    const first = this.records.get(ids[0]), members = this.members();
    if (!first || ids.some(id => this.records.get(id)?.source.path !== from)) throw new Error("A task to move is no longer in its note.");
    this.assertSourceEditor(first, fromFile, actor);
    if (toFile && !(toFile instanceof TFile)) throw new Error("The member task path is not a Markdown file.");
    if (!toFile && !isRolledTaskPath(to)) throw new Error("The member task note is missing.");
    this.plugin.validateNotePath(to); this.personalPaths.add(to);
    if (!this.allowedSource(to)) throw new Error("The member task note is explicitly excluded.");
    this.assertAccess("edit", from, { doc: this.accessDoc(this.documents.get(from)), actor });
    this.assertAccess(toFile ? "edit" : "create", to, { ...(toFile ? { doc: this.accessDoc(this.documents.get(to)) } : {}), actor });
    await this.queueEdits([from, to], async () => {
      const rawFrom = await vault.read(fromFile), rawTo = toFile ? await vault.read(toFile) : null;
      if (digest(rawFrom) !== this.files.get(from) || (toFile && digest(rawTo) !== this.files.get(to))) throw new Error("A member task note changed; the next run moves the tasks.");
      const fromDoc = this.documentSnapshot(from, rawFrom), toDoc = toFile ? this.documentSnapshot(to, rawTo) : null;
      assertCanEdit(fromDoc, actor); this.assertAccess("edit", from, { doc: this.accessDoc(fromDoc), actor });
      if (toFile) { this.assertSourceEditor(toDoc, toFile, actor); assertCanEdit(toDoc, actor); this.assertAccess("edit", to, { doc: this.accessDoc(toDoc), actor }); }
      else this.assertAccess("create", to, { actor });
      const base = rawTo ?? this.rolledDocument(fromDoc.values.owner || actor, to, rawFrom.includes("\r\n") ? "\r\n" : "\n");
      // The destination's IDs, read now: a block that is already there (another device moved it) is not written again,
      // and leaves the source only when the two copies hold the same task data.
      const there = new Map((parsePersonalTasks(base)?.tasks || []).map(task => [task.data.id, task.data]));
      const taken = removeBlocks(rawFrom, ids);
      for (const block of taken.blocks) if (there.has(block.data.id) && stable(there.get(block.data.id)) !== stable(block.data)) throw new Error("A task is in both member task notes with different data; both are kept for review.");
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
        if (Buffer.byteLength(text, "utf8") > this.scope.maxFileBytes) throw new Error("Member task note exceeds 1 MiB; no text was written.");
        scanMarkdown(path, text, parseYaml, members); // Validate identities and block limits before persisting.
      }
      const check = () => { this.assertActor(actor); if (!this.allowedSource(to) || !this.allowedSource(from)) throw new Error("The member task note left the allowed scope."); };
      check();
      let created = null;
      if (toFile) await vault.process(toFile, current => { check(); if (digest(current) !== digest(rawTo)) throw new Error("A member task note changed; the next run moves the tasks."); return nextTo; });
      else { if (vault.getAbstractFileByPath(to)) throw new Error("Member task note appeared; retry without replacing it."); created = await vault.create(to, nextTo); }
      try {
        await vault.process(fromFile, current => {
          this.assertSourceEditor(first, fromFile, actor); check();
          if (digest(current) !== digest(rawFrom)) throw new Error("A member task note changed; the next run moves the tasks.");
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
    });
    for (const id of ids) this.explained.set(id, this.flushes);
    await this.audit({ action, actor, ids, path: from, to });
  }
  // Whether a changed pair (history-store.js changedPair) says only that a member task moved between the task files of
  // one member folder: a rollover or a return, which its own record already names.
  movedBetweenTaskFiles([before, after]) {
    const only = side => Object.keys(side).every(key => key === "id" || key === "source") && side.source && Object.keys(side.source).length === 1 && typeof side.source.path === "string";
    if (!only(before) || !only(after)) return false;
    const a = before.source.path, b = after.source.path;
    return isPersonalTaskPath(a) && isPersonalTaskPath(b) && a.slice(0, a.lastIndexOf("/")) === b.slice(0, b.lastIndexOf("/"));
  }
  // ---- Whiteboard positions (board-layout.js, 0.1.0-dev.5) ----
  // Each device keeps the positions of the cards it moved in its own file of <store>/state/boards/default/ and rewrites
  // only that file; the layout everyone sees is the fold of all files (per task the newest move).
  boardFolder() { return `${place("boards")}/default`; }
  // The fold of every device's file: { nodes: [{ id, x, y, at }] }, sorted by task ID.
  async boardLayout() {
    const nodes = await this.foldBoardFiles();
    this.boardKey = stable(nodes);
    return { nodes };
  }
  async foldBoardFiles() {
    const adapter = this.app.vault.adapter, folder = this.boardFolder(), lists = [];
    if (!await adapter.exists(folder)) return [];
    for (const file of (await adapter.list(folder)).files) {
      if (!fileOwner(file.slice(folder.length + 1)) || (this.app.vault.getAbstractFileByPath?.(file)?.stat?.size || 0) > BOARD_FILE_BYTES) continue;
      assertPhysicalPath(adapter.getBasePath?.(), file);
      try { lists.push(parseLayout(await adapter.read(file))); } catch { /* A file that went away mid-sync counts next time. */ }
    }
    return foldLayout(lists, { now: Date.now() });
  }
  // Merges the cards this device moved (`nodes`: [{ id, x, y, at }]) into its own file: per task the newer move stays,
  // entries of tasks that no longer exist leave (only while a complete index can say so), and the file is written only
  // when its text changes. Resolves with { path, changed }.
  setBoardLayout({ nodes } = {}) {
    const run = (this.boardQueue || Promise.resolve()).then(async () => {
      this.assertWrite(); const actor = this.actor;
      if (!Array.isArray(nodes) || nodes.length > MAX_NODES || nodes.some(item => !layoutNode(item))) throw new Error("Provide nodes as a list of { id, x, y, at }: a task id, two finite numbers and an ISO time.");
      const device = deviceIdOf(this.app);
      if (!device) throw new Error("This device has no Orbit device ID yet. Reload Orbit Identity, then move the card again.");
      const adapter = this.app.vault.adapter, folder = this.boardFolder(), path = `${folder}/${fileName(actor, device)}`;
      assertPhysicalPath(adapter.getBasePath?.(), path);
      const before = await adapter.exists(path) ? await adapter.read(path) : "";
      const peers = await this.foldBoardFiles();
      const preserved = this.quarantinedPersistedIds();
      const complete = Boolean(this.stateKey) && !this.diagnostics.length && !this.hasQuarantinedTaskSource();
      const exists = id => !complete || this.records.has(id) || preserved.has(id) || Boolean(this.plugin.journal.get("task", id));
      const text = serializeLayout(mergeLayout(parseLayout(before), nodes, exists, { peers }));
      this.assertActor(actor);
      if (text !== before) { await this.ensureFolder(folder); await adapter.write(path, text); }
      await this.boardLayoutChanged();
      return { path, changed: text !== before };
    });
    this.boardQueue = run.catch(() => {});
    return run;
  }
  // Tells the views when the fold changed: after this device's own write, and after a vault event in the board's folder
  // (another device's file arrived with a sync).
  async boardLayoutChanged() {
    if (this.disposed) return;
    const key = stable(await this.foldBoardFiles());
    if (key === this.boardKey) return;
    this.boardKey = key; this.app.workspace.trigger("orbit-board-layout:changed");
  }
  boardFileChanged(path) {
    if (this.disposed || typeof path !== "string" || !within(path, place("boards"))) return;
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
  async createDocument(path, content = "") {
    this.assertWrite(); const actor = this.actor; await this.readyAccess();
    this.plugin.validateNotePath(path);
    this.assertAccess("create", path, { actor });
    if (typeof content !== "string" || content.length > 1048576) throw new Error("Document content is too large.");
    if (await this.app.vault.adapter.exists(path)) throw new Error("Document exists; nothing was overwritten.");
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (parent && !await this.app.vault.adapter.exists(parent)) throw new Error("Create the approved destination folder first.");
    const parsed = splitFrontmatter(content, parseYaml); let fm = parsed.properties;
    // A note takes only the fields of its kind (properties.js). The store, the other agent folders, a note that says
    // `workspace: agent` and Split Explorer's Agent section hold agent files: dates, never people or review fields.
    let section = null;
    if (inStore(path) || agentFolderOf(path) !== null || fm.workspace === "agent") section = "agent";
    else { try { section = this.plugin.extension?.sectionOf?.(path) ?? null; } catch { section = null; } }
    const kind = kindOf(fm, { section });
    if (kind === "agent-file") {
      // Keys of the property model that an agent file does not carry go; keys outside the model stay as the caller wrote them.
      const own = new Set([...KINDS["agent-file"].required, ...KINDS["agent-file"].optional]), model = new Set([...ORDER, ...LEGACY_KEYS]);
      fm = Object.fromEntries(Object.entries(fm).filter(([key]) => own.has(key) || !model.has(key)));
    } else if (kind !== "member-board") {
      // The operator is not necessarily the author of Agent/API prose.
      // Explicit Author: [] is authoritative; never replace it with the local actor.
      const legacyOwner = documentOwner(fm);
      fm.Author = Object.prototype.hasOwnProperty.call(fm, "Author") || Object.prototype.hasOwnProperty.call(fm, "orbit_author") ? canonicalAuthors(fm) : [];
      if (legacyOwner && !Object.prototype.hasOwnProperty.call(fm, "orbit_owner")) fm.orbit_owner = legacyOwner;
      delete fm.orbit_author;
      if (!fm.origin) fm.origin = "agent";
    }
    if (!fm.added) fm.added = localDate();
    if (!fm.updated) fm.updated = fm.added;
    this.assertActor(actor); this.plugin.validateNotePath(path);
    this.assertAccess("create", path, { actor });
    // Canonical front matter (properties.js): serialize writes the block, plan gives every standard value its canonical
    // form. A nested value, which that form does not hold, is written as the host writes YAML.
    let text;
    try {
      text = `${serialize(fm)}${parsed.body}`;
      const planned = plan(text, { path, section });
      if (!planned.refused && planned.changed) text = planned.text;
    } catch { text = `---\n${stringifyYaml(ordered(fm)).trimEnd()}\n---\n${parsed.body}`; }
    const file = await this.app.vault.create(path, text);
    await this.audit({ action: "create-document", actor, path }); return { path: file.path, authors: Array.isArray(fm.Author) ? fm.Author : [] };
  }
  async updateDocument(path, patch, expectedHash, options = {}) {
    this.assertWrite(); const actor = this.actor; await this.readyAccess();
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
      this.assertAccess("edit", path, { doc: this.accessDoc(record), actor });
      if (fm.orbit_kind !== "document-task" && Object.keys(patch).some(key => !["priority", "permission", "editors", "assignee", "assignees", "decisionId"].includes(key))) throw new Error("Mark the source as orbit_kind: document-task before editing its execution properties.");
      const task = scanMarkdown(path, current, parseYaml, this.members()).find(item => item.source.structure === "document");
      if (task) this.validateRelations(task.id, { ...task.values, ...patch }, task.values);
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
      const next = patchProperties(current, changes, this.propertyOptions(path));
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
    this.disposed = true; clearTimeout(this.timer); clearTimeout(this.packTimer); clearTimeout(this.repairTimer); clearTimeout(this.boardTimer); clearTimeout(this.baselineTimer); this.baselineTimer = null;
    void this.flushHistory({ final: true }).catch(() => {}).finally(() => this.flushBaseline()); // Started, never awaited: unload does not wait for it.
    void this.historyStore.dispose?.().catch?.(() => {});
  }
}
module.exports = { WorkspaceService, MAP, localDate, validateTaskPatch, createdKey };
