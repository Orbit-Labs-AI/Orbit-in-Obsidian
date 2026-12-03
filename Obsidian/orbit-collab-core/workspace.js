"use strict";
const { parseYaml, stringifyYaml, TFile } = require("obsidian");
const { newId } = require("../orbit-core/runtime/ids");
const { validLogin } = require("../orbit-core/runtime/login");
const { safeNotePath } = require("../orbit-core/storage/vault-paths");
const { STATUSES, PRIORITIES, LEGACY_ROOT, eventPath } = require("../orbit-core/collab/core-constants");
const { place, storeRoot, currentLayout, recordAt, inStore } = require("./store-layout");
const { agentFolderOf } = require("./vault-paths");
const { storeReadme, readmeFolders } = require("./store-pages");
const { DEFAULT_SCOPE, digest, stableId, safePath, archivedPath, hiddenPath, assertPhysicalPath, within, inScope, validateScope, loginList, splitFrontmatter, scanMarkdown, patchBlock, linkChildren, hasConflictMarkers } = require("./markdown");
const { canvasData, MAX_CANVAS_ITEMS } = require("./canvas");
const { assertCanEdit, canEdit } = require("./permissions");
const { appendTask, updatePersonalTask, parsePersonalTasks, staleParentLabel, syncComments, emptyRegion, MANAGED_NOTICE, isPersonalTaskPath, isLiveTaskPath, isRolledTaskPath, rolledTaskPath, rolledTitle, removeBlocks, insertBlocks } = require("./personal-tasks");
const { t } = require("../orbit-core/runtime/i18n");
const { canonicalAuthors, documentAuthors, documentOwner } = require("./document-metadata");
const { HistoryStore, observedItem, involved, stable, changedPair, sameChange } = require("./history-store");
const { ordered, ORDER, KINDS, LEGACY_KEYS, AGENT_ID, kindOf, serialize, plan, pageProperties } = require("./properties");
const { parse: parseLayout, serialize: serializeLayout, fold: foldLayout, merge: mergeLayout, node: layoutNode, fileName, fileOwner, MAX_NODES } = require("./board-layout");
const { deviceIdOf } = require("./account-state");
const { relatedTo, convertedMentions, assignedDocuments } = require("./relevance");
const { compactHistory } = require("./history-compact");
const { refusal, REASONS } = require("./task-graph");
const { todayIso } = require("../orbit-core/runtime/dates");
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
const SCAN_BATCH = 24, BASELINE_DELAY_MS = 1000;
const SCAN_DEBOUNCE_MS = 900, SCAN_MAX_WAIT_MS = 2000;
const RECORDS_DELTA_LOG_LIMIT = 64;
const CHANGE_BUS_KEY = Symbol.for("orbit.changes.v1");
const PERSIST_RETRY_MS = 30000, PERSIST_RETRY_MAX_MS = 600000;
const SOURCE_CACHE_SCHEMA = 1, SOURCE_CACHE_WRITE_MS = 30000, SOURCE_CACHE_MAX_WAIT_MS = 600000, SOURCE_CACHE_MAX_BYTES = 16777216;
const VOLATILE_SOURCE_KEYS = ["documentHash", "editorHash", "line", "endLine", "primaryLine"];
const EMPTY_RECORDS_DELTA = Object.freeze({ changed: Object.freeze([]), removed: Object.freeze([]), headsOnly: Object.freeze([]) });
const EMPTY_DOCUMENTS_DELTA = Object.freeze({ changed: Object.freeze([]), removed: Object.freeze([]) });
const derivedKey = record => `${record.depth ?? ""}\0${record.parentId ?? ""}\0${(record.childIds || []).join(",")}\0${record.progress?.done ?? ""}/${record.progress?.total ?? ""}\0${(record.relatedIds || []).join(",")}`;
function steadyForm(record) {
  const source = { ...record.source };
  for (const key of VOLATILE_SOURCE_KEYS) delete source[key];
  return stable({ ...record, heads: undefined, source });
}
const volatileForm = record => stable([record.heads, VOLATILE_SOURCE_KEYS.map(key => record.source?.[key] ?? null)]);
function recordChange(before, after) {
  if (steadyForm(before) !== steadyForm(after)) return "changed";
  return volatileForm(before) === volatileForm(after) ? "" : "heads";
}
const sameDocument = (before, after) => before.file === after.file && before.documentKey === after.documentKey
  && stable([before.values, before.assignees, before.source]) === stable([after.values, after.assignees, after.source]);
function recordsDelta(previous, next, derivedBefore) {
  const changed = [], removed = [], headsOnly = [];
  for (const [id, record] of next) {
    const before = previous.get(id);
    if (!before) changed.push(id);
    else if (before === record) { if (derivedBefore.get(record) !== derivedKey(record)) changed.push(id); }
    else {
      const change = recordChange(before, record);
      if (change === "changed") changed.push(id);
      else if (change === "heads") headsOnly.push(id);
    }
  }
  for (const id of previous.keys()) if (!next.has(id)) removed.push(id);
  return { changed, removed, headsOnly };
}
function documentsDelta(previous, next) {
  const changed = [], removed = [];
  for (const [path, document] of next) {
    const before = previous.get(path);
    if (before !== document && (!before || !sameDocument(before, document))) changed.push(path);
  }
  for (const path of previous.keys()) if (!next.has(path)) removed.push(path);
  return { changed, removed };
}
function contentPaths(delta, previous, next) {
  const paths = new Set();
  for (const id of [...delta.changed, ...delta.headsOnly, ...delta.removed]) {
    for (const record of [previous.get(id), next.get(id)]) if (typeof record?.source?.path === "string") paths.add(record.source.path);
  }
  return [...paths];
}
const namesPeople = raw => raw.includes("@") || raw.includes("orbit_assignees");
const historyPath = path => typeof path === "string" && (within(path, place("history")) || within(path, place("historyPacks")));
const deltaSize = delta => delta.changed.length + delta.removed.length + (delta.headsOnly?.length || 0);
const frozenDelta = delta => Object.freeze(Object.fromEntries(Object.entries(delta).map(([key, list]) => [key, Object.freeze([...list])])));
function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}
function mergeRecordDeltas(deltas) {
  const changed = new Set(), removed = new Set(), headsOnly = new Set();
  for (const delta of deltas) {
    for (const id of delta.removed) { changed.delete(id); headsOnly.delete(id); removed.add(id); }
    for (const id of delta.changed) { removed.delete(id); headsOnly.delete(id); changed.add(id); }
    for (const id of delta.headsOnly) if (!changed.has(id) && !removed.has(id)) headsOnly.add(id);
  }
  return { changed: [...changed], removed: [...removed], headsOnly: [...headsOnly] };
}
const FLUSH_DELAY_MS = 60000, FLUSH_MAX_MS = 600000, PACK_DELAY_MS = 180000;
const REPAIR_DELAY_MS = 2500;
const BOARD_FILE_BYTES = 4194304, BOARD_EVENT_MS = 300;
const DAY_MS = 86400000, ROLL_EVERY_MS = DAY_MS, ROLL_BYTES = 262144, ROLL_STALE_MS = 90 * DAY_MS, ROLL_AGE_MS = 30 * DAY_MS, ROLL_PAUSE_MS = 120000, ROLL_RETRY_MS = 600000;
const OBSERVED = "Observed source state, not proof that the observing member authored external changes.";
const primaryText = record => record.source.text.split("\n")[(record.source.primaryLine ?? record.source.line) - record.source.line] || "";
const MAP = { note: "orbit_related_note", title: "orbit_title", description: "orbit_description", status: "orbit_status", priority: "orbit_priority", labels: "orbit_labels", project: "orbit_project", cycle: "orbit_cycle", due: "orbit_due", decisionId: "orbit_decision", blockedBy: "orbit_blocked_by", rank: "orbit_rank", archived: "orbit_archived", parentId: "orbit_parent_id", permission: "orbit_permission", editors: "orbit_editors", related: "orbit_related" };
const PROMOTE_FIELDS = ["title", "description", "assignees", "priority", "due", "labels", "project", "cycle", "status"];
const stripMarkers = text => String(text).replace(/[ \t]*<!--\s*orbit-[\s\S]*?-->/g, "").replace(/[ \t]+\^orbit-[\w-]+(?=\s|$)/g, "");
function createdKey(record) {
  const at = Date.parse(record?.values?.createdAt || ""), rank = Number(record?.values?.rank);
  if (Number.isFinite(at)) return [0, at];
  if (Number.isFinite(rank) && Math.abs(rank) >= 1e11) return [0, Math.abs(rank)];
  return [1, Number.isFinite(rank) ? rank : 0];
}
const TASK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const INVALID_FIELD_TEXT = Object.freeze({ title: "Invalid title.", description: "Invalid description.", project: "Invalid project.", cycle: "Invalid cycle.", due: "Invalid due.", decisionId: "Invalid decisionId.", note: "Invalid note.", labels: "Invalid labels.", blockedBy: "Invalid blockedBy." });
const invalidPatch = message => Object.assign(new Error(message), { code: "INVALID_ARGUMENT" });
function validateTaskPatch(patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch) || Object.keys(patch).some(k => ![...Object.keys(MAP), "assignee", "assignees", "note", "links", "mentions"].includes(k))) throw invalidPatch("Unsupported native task field.");
  if (patch.mentions !== undefined && (!Array.isArray(patch.mentions) || patch.mentions.length > 100 || patch.mentions.some(id => typeof id !== "string" || !TASK_ID.test(id)) || new Set(patch.mentions).size !== patch.mentions.length)) throw invalidPatch("Link up to 100 distinct mentions.");
  if (patch.links !== undefined && (!Array.isArray(patch.links) || patch.links.length > 20 || patch.links.some(path => !safeNotePath(path)) || new Set(patch.links).size !== patch.links.length)) throw invalidPatch("Link up to 20 distinct Markdown notes outside private and archive folders.");
  for (const key of ["title", "description", "project", "cycle", "due", "decisionId", "note"]) if (patch[key] !== undefined && (typeof patch[key] !== "string" || patch[key].length > (key === "description" ? 10000 : 1024) || patch[key].includes("\0"))) throw invalidPatch(INVALID_FIELD_TEXT[key]);
  if (patch.title !== undefined && (!patch.title.trim() || patch.title.length > 300 || /[\r\n]/.test(patch.title))) throw invalidPatch("Enter a title of 1–300 characters on one line.");
  if (patch.status !== undefined && !STATUSES.includes(patch.status)) throw invalidPatch("Unknown status.");
  if (patch.priority !== undefined && !PRIORITIES.includes(patch.priority)) throw invalidPatch("Unknown priority.");
  if (patch.permission !== undefined && !["team", "participants", "owner"].includes(patch.permission)) throw invalidPatch("Unknown permission.");
  if (patch.editors !== undefined && (!Array.isArray(patch.editors) || patch.editors.length > 100 || patch.editors.some(login => !validLogin(login)))) throw invalidPatch("Invalid editors.");
  if (patch.parentId !== undefined && patch.parentId !== "" && !TASK_ID.test(patch.parentId)) throw invalidPatch("Invalid parentId.");
  if (patch.assignees !== undefined && (!Array.isArray(patch.assignees) || patch.assignees.length > 100 || patch.assignees.some(v => !validLogin(v)))) throw invalidPatch("Invalid assignees.");
  if (patch.assignee !== undefined && patch.assignee !== "" && !validLogin(patch.assignee)) throw invalidPatch("Invalid assignee.");
  if (patch.rank !== undefined && !Number.isFinite(patch.rank)) throw invalidPatch("Invalid rank.");
  if (patch.archived !== undefined && typeof patch.archived !== "boolean") throw invalidPatch("Invalid archived value.");
  if (patch.related !== undefined && (!Array.isArray(patch.related) || patch.related.length > 100 || patch.related.some(id => typeof id !== "string" || !TASK_ID.test(id)) || new Set(patch.related).size !== patch.related.length)) throw invalidPatch("Relate up to 100 distinct tasks.");
  for (const key of ["labels", "blockedBy"]) if (patch[key] !== undefined && (!Array.isArray(patch[key]) || patch[key].length > 100 || patch[key].some(v => typeof v !== "string" || v.length > 100))) throw invalidPatch(INVALID_FIELD_TEXT[key]);
  if (patch.note && !safePath(patch.note)) throw invalidPatch("Use a safe Markdown related-note path.");
  if (patch.due && (!/^\d{4}-\d\d-\d\d$/.test(patch.due) || Number.isNaN(Date.parse(patch.due)) || new Date(patch.due).toISOString().slice(0, 10) !== patch.due)) throw invalidPatch("Use a valid YYYY-MM-DD due date.");
}
function propertyLines(key, value) {
  try { return serialize({ [key]: value }).split("\n").slice(1, -2); }
  catch { return stringifyYaml({ [key]: value }).trimEnd().split(/\r?\n/); }
}
function patchProperties(raw, changes, options = {}) {
  const parsed = splitFrontmatter(raw, parseYaml), eol = raw.includes("\r\n") ? "\r\n" : "\n";
  if (!parsed.prefix) {
    try { return `${serialize(changes).replace(/\n/g, eol)}${raw}`; }
    catch { return `---${eol}${stringifyYaml(changes).trimEnd().replace(/\r?\n/g, eol)}${eol}---${eol}${raw}`; }
  }
  const block = frontmatterBlock(parsed);
  if (!block.yaml.trim().startsWith("{") && !block.dotted) {
    const planned = planProperties(raw, parsed, block, changes, eol, options);
    if (planned !== null) return planned;
  }
  return editProperties(parsed, block, changes, eol);
}
function frontmatterBlock(parsed) {
  const open = /^(?:\uFEFF)?---\r?\n/.exec(parsed.prefix)[0], yaml = parsed.frontmatter || "", tail = parsed.prefix.slice(open.length + yaml.length);
  return { open, yaml, tail, dotted: /^(?:\r?\n)?\.\.\./.test(tail) };
}
function planProperties(raw, parsed, block, changes, eol, { path = "", section = null, location = null } = {}) {
  try {
    const standard = {}, other = {};
    for (const [key, value] of Object.entries(changes)) (ORDER.includes(key) ? standard : other)[key] = value;
    const text = Object.keys(other).length ? editProperties(parsed, block, other, eol) : raw;
    const result = plan(text, { path, section, location, patch: standard });
    if (result.refused) return null;
    const after = splitFrontmatter(result.text, parseYaml).properties, touched = new Set(result.changes.filter(change => change.key && !["format", "patch"].includes(change.what)).map(change => change.key));
    for (const key of new Set([...Object.keys(parsed.properties), ...Object.keys(after), ...Object.keys(changes)])) {
      const wanted = Object.prototype.hasOwnProperty.call(changes, key) ? changes[key] : parsed.properties[key];
      if (JSON.stringify(after[key]) !== JSON.stringify(wanted) && (Object.prototype.hasOwnProperty.call(changes, key) || !touched.has(key))) return null;
    }
    return result.text;
  } catch { return null; }
}
function editProperties(parsed, block, changes, eol) {
  let yaml = block.yaml;
  if (yaml.trim().startsWith("{")) {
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
      const lines = yaml ? yaml.split(/\r?\n/) : [], hits = lines.map((line, index) => line.startsWith(`${key}:`) ? index : -1).filter(index => index >= 0);
      if (hits.length > 1) throw new Error("Duplicate frontmatter key; preserve it for review.");
      const replacement = propertyLines(key, value);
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
  return `${block.open}${yaml}${block.yaml || !yaml || /^\r?\n/.test(block.tail) ? "" : eol}${block.tail}${parsed.body}`;
}
function createdProperties(input, actor, authorship) {
  const fm = { ...input }, own = key => Object.prototype.hasOwnProperty.call(fm, key);
  const owner = documentOwner(fm), named = own("Author") || own("orbit_author");
  if (own("origin") || own("orbit_reviewers")) {
    fm.Author = named ? canonicalAuthors(fm) : [];
    if (owner && !own("orbit_owner") && !own("Owner")) fm.orbit_owner = owner;
    delete fm.orbit_author;
    if (!fm.origin) fm.origin = "agent";
    return fm;
  }
  fm.Author = named ? canonicalAuthors(fm) : [authorship === "operator" ? actor : AGENT_ID];
  if (!own("Owner")) fm.Owner = owner || actor;
  for (const key of ["orbit_author", "orbit_owner"]) delete fm[key];
  for (const [key, value] of Object.entries(pageProperties(fm.Owner))) if (!own(key)) fm[key] = value;
  return fm;
}

class WorkspaceService {
  constructor(plugin) {
    this.version = 1; this.plugin = plugin; this.app = plugin.app; this.scope = clone(DEFAULT_SCOPE); this.records = new Map(); this.files = new Map(); this.documents = new Map(); this.roster = [];
    this.scopeError = ""; this.scopeLoaded = false; this.diagnostics = []; this.running = null; this.pending = false; this.disposed = false; this.persisted = null; this.queue = Promise.resolve(); this.editQueue = new Map(); this.personalPaths = new Set();
    this.queryCache = null; this.lastCleanScan = null; this.rosterMemo = null;
    this.archivedIds = new Set(); this.archivedMoves = new Set(); this.movedPaths = null;
    this.deletedIds = new Set();
    this.historyStore = new HistoryStore(this.app.vault.adapter, { cache: this.localFile("history-entries.json"), logger: plugin.logger });
    this.flushPlan = null; this.flushing = null; this.flushes = 0; this.explained = new Map();
    this.baselineTimer = null; this.pendingBaseline = null; this.baselineFlush = null;
    this.revision = 0; this.recordsRevision = 0; this.documentsRevision = 0; this.stateKey = ""; this.shown = ""; this.shownQuarantine = "[]"; this.journalSeen = undefined; this.settled = false;
    this.recordsLog = []; this.snapshotCache = null; this.frozenViews = new WeakMap(); this.relationRowsShown = new Map(); this.publishedLayout = null; this.publishedGeneration = null;
    this.scanWaitStarted = 0; this.forcedPaths = new Set(); this.goneOnDisk = new Set(); this.restored = false; this.scopeLoading = null; this.starting = null; this.listening = false;
    this.persisting = null; this.persistQueued = false; this.persistRetryTimer = null; this.persistFailures = 0; this.persistenceIssue = "";
    this.storeReadyFor = ""; this.writtenParses = new Map(); this.sourceCacheTimer = null; this.sourceCacheDirty = false; this.sourceCacheWrite = null;
    this.firstPublication = new Promise(resolve => { this.firstPublished = resolve; });
    this.quarantine = new Map();
    this.vaultGeneration = 0; this.relationMemo = new WeakMap(); this.projections = new WeakMap();
    this.recorded = { archived: new Set(), deleted: new Set() };
    this.packTimer = null; this.packStarted = false; this.packResult = null;
    this.repairTimer = null; this.movesSeen = 0; this.parentTitles = null;
  }
  get actor() { return this.plugin.getActor(); }
  localFile(name) {
    const dir = this.plugin.manifest?.dir || `${this.app.vault.configDir || ".obsidian"}/plugins/orbit-identity`;
    return `${dir}/${name}`;
  }
  localIndexPath(actor) { return this.localFile(`index/${actor}.json`); }
  members() { return this.plugin.getMembers?.() || this.plugin.api?.getMembers?.() || [...this.roster, ...this.plugin.journal.list("member").map(record => ({ id: record.id, ...record.values }))]; }
  enqueue(operation) { const result = this.queue.then(operation); this.queue = result.catch(() => {}); return result; }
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
  get(id) { const record = this.records.get(id); return record ? this.view(record) : null; }
  list() { const result = []; for (const record of this.records.values()) result.push(this.view(record)); return result; }
  has(id) { return this.records.has(id); }
  get size() { return this.records.size; }
  quarantined() { return [...this.quarantine].map(([path, entry]) => ({ path, message: entry.message, since: entry.since })); }
  snapshot() {
    const revision = this.recordsRevision;
    if (this.snapshotCache?.revision === revision && this.snapshotCache.records === this.records) return this.snapshotCache.snapshot;
    const views = [], byId = new Map();
    for (const record of this.records.values()) { const view = this.frozenView(record); views.push(view); byId.set(record.id, view); }
    const snapshot = Object.freeze({
      revision,
      size: views.length,
      restored: this.restored,
      records: Object.freeze(views),
      get: id => byId.get(id) || null,
      has: id => byId.has(id),
      changes: since => this.recordsChanges(since, revision),
    });
    this.snapshotCache = { revision, records: this.records, snapshot };
    return snapshot;
  }
  frozenView(record) {
    const moved = this.relations(record), relationKey = moved ? stable([moved.links, moved.note]) : "", derived = derivedKey(record);
    const cached = this.frozenViews.get(record);
    if (cached && cached.relationKey === relationKey && cached.derived === derived) return cached.view;
    const view = deepFreeze(this.view(record));
    this.frozenViews.set(record, { relationKey, derived, view });
    return view;
  }
  recordsChanges(since, upTo = this.recordsRevision) {
    if (!Number.isInteger(since) || since > upTo) return null;
    if (since === upTo) return { changed: [], removed: [], headsOnly: [] };
    const entries = this.recordsLog.filter(entry => entry.revision > since && entry.revision <= upTo);
    if (entries.length !== upTo - since || entries.some(entry => entry.delta === null)) return null;
    return mergeRecordDeltas(entries.map(entry => entry.delta));
  }
  whenPublished() { return this.firstPublication; }
  publish({ records, documents, paths, archived = false, restored = false, verified = false } = {}) {
    const quarantine = this.quarantined(), quarantineKey = stable(quarantine.map(entry => [entry.path, entry.message]));
    const shown = stable([quarantineKey, this.diagnostics, this.persistenceIssue]);
    const recordsMoved = records === null || Boolean(records && deltaSize(records)), documentsMoved = documents === null || Boolean(documents && deltaSize(documents));
    const quarantineMoved = quarantineKey !== this.shownQuarantine;
    if (!recordsMoved && !documentsMoved && !archived && !restored && !verified && shown === this.shown) return false;
    this.shown = shown; this.shownQuarantine = quarantineKey;
    if (recordsMoved || quarantineMoved) {
      this.recordsRevision++;
      this.recordsLog.push({ revision: this.recordsRevision, delta: records === null ? null : records || EMPTY_RECORDS_DELTA });
      if (this.recordsLog.length > RECORDS_DELTA_LOG_LIMIT) this.recordsLog.splice(0, this.recordsLog.length - RECORDS_DELTA_LOG_LIMIT);
    }
    if (documentsMoved) this.documentsRevision++;
    this.revision++;
    const payload = Object.freeze({
      revision: this.revision, recordsRevision: this.recordsRevision, documentsRevision: this.documentsRevision,
      records: records === null ? null : frozenDelta(records || EMPTY_RECORDS_DELTA),
      documents: documents === null ? null : frozenDelta(documents || EMPTY_DOCUMENTS_DELTA),
      quarantine: Object.freeze(quarantine.map(entry => Object.freeze(entry))),
      diagnostics: Object.freeze([...this.diagnostics]),
      persistence: this.persistenceIssue,
      archived, restored,
    });
    this.firstPublished();
    this.app.workspace.trigger("orbit-workspace:changed", payload);
    this.announce(records === null ? null : recordsMoved ? paths || [] : [], documents === null ? null : documentsMoved ? [...documents.changed, ...documents.removed] : []);
    return true;
  }
  announce(contentChanged, metadataChanged) {
    const bus = this.app[CHANGE_BUS_KEY];
    if (typeof bus?.publish !== "function" || (contentChanged !== null && !contentChanged.length && metadataChanged !== null && !metadataChanged.length)) return;
    try {
      if (contentChanged === null || contentChanged.length) bus.publish("vault.content", { paths: contentChanged });
      if (metadataChanged === null || metadataChanged.length) bus.publish("vault.metadata", { paths: metadataChanged });
    } catch (error) { this.plugin.logger?.warn?.("workspace.announce-failed", { error: error?.name || "Error" }); }
  }
  follow(path, hint = null) {
    if (typeof path !== "string" || !path) return path;
    let next = null;
    try { next = this.plugin.moves?.resolve?.(path) ?? null; } catch { next = null; }
    if (next && next !== path && safeNotePath(next) && !archivedPath(next, this.app)) return next;
    const vault = this.app.vault;
    const name = value => value.split("/").at(-1), to = hint?.path;
    return to && to !== path && hint.target !== path && name(to) === name(path) && !next && !vault.getAbstractFileByPath(path) && safeNotePath(to) && !archivedPath(to, this.app) && vault.getAbstractFileByPath(to) ? to : path;
  }
  metaHints(text, sourcePath) {
    const line = String(text || "").split(/\r?\n/).find(row => /<!-- orbit-meta -->\s*$/.test(row)), start = line ? line.indexOf("文档：") : -1;
    if (start < 0 || typeof this.app.metadataCache?.getFirstLinkpathDest !== "function") return [];
    const paths = [], pattern = /\s*(?:·\s*)?\[(?:\\.|[^\]\\])*\]\((<[^>\r\n]*>|[^)\s]*)\)/y;
    pattern.lastIndex = start + "文档：".length;
    for (let match; (match = pattern.exec(line));) {
      let target = (match[1].startsWith("<") ? match[1].slice(1, -1) : match[1]).split("#")[0];
      try { target = decodeURIComponent(target); } catch {}
      let file = null;
      try { file = target ? this.app.metadataCache.getFirstLinkpathDest(target, sourcePath) : null; } catch { file = null; }
      paths.push({ target, path: typeof file?.path === "string" ? file.path : "" });
    }
    return paths;
  }
  followLinks(links, hints = []) {
    return [...new Set(links.map((path, index) => this.follow(path, hints.length === links.length ? hints[index] : null)))];
  }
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
  view(record) {
    const copy = cloneRecord(record), moved = this.relations(record);
    if (moved?.links) copy.values.links = [...moved.links];
    if (moved?.note) copy.values.note = moved.note;
    return copy;
  }
  relationRows() {
    const rows = new Map();
    for (const record of this.records.values()) { const moved = this.relations(record); if (moved) rows.set(record.id, stable([moved.links, moved.note])); }
    return rows;
  }
  relationChanges() {
    const rows = this.relationRows(), changed = [];
    for (const [id, row] of rows) if (this.relationRowsShown.get(id) !== row) changed.push(id);
    for (const id of this.relationRowsShown.keys()) if (!rows.has(id) && this.records.has(id)) changed.push(id);
    this.relationRowsShown = rows;
    return changed;
  }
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
  isStaleRelated(refId, ownerId = "") {
    if (typeof refId !== "string" || !refId || refId === ownerId) return true;
    return this.deletedIds.has(refId) || this.archivedIds.has(refId) || Boolean(this.records.get(refId)?.values?.archived);
  }
  staleRelations(data, hints = []) {
    const patch = {};
    if (Array.isArray(data?.links) && data.links.length) { const links = this.followLinks(data.links, hints); if (stable(links) !== stable(data.links)) patch.links = links; }
    if (typeof data?.note === "string" && data.note) { const note = this.follow(data.note); if (note !== data.note && safePath(note)) patch.note = note; }
    if (Array.isArray(data?.related) && data.related.length) {
      const seen = new Set(), kept = [];
      for (const refId of data.related) {
        if (seen.has(refId) || this.isStaleRelated(refId, data.id || "")) continue;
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
  start() {
    if (!this.starting) {
      const run = this.startOnce();
      this.starting = run;
      run.catch(() => { if (this.starting === run) this.starting = null; });
    }
    return this.starting;
  }
  restore() {
    if (!this.restoring) {
      const run = this.restoreOnce();
      this.restoring = run;
      run.catch(() => { if (this.restoring === run) this.restoring = null; });
    }
    return this.restoring;
  }
  async restoreOnce() {
    if (this.scopeLoading) await this.scopeLoading.catch(() => {});
    if (!this.scopeLoaded) await this.loadScope();
    return this.restoreSources();
  }
  async startOnce() {
    this.startRequested = true;
    this.listen();
    await this.restore();
    if (this.actor) {
      try { await this.ensureStore(); await this.mirrorLegacy(); }
      catch (error) { this.plugin.logger?.warn?.("workspace.store-check-failed", { error: error?.message || "Error" }); }
    }
    void this.loadArchived();
    await this.scan();
    this.schedulePacking();
  }
  listen() {
    if (this.listening) return;
    this.listening = true;
    this.plugin.registerEvent(this.app.vault.on("create", file => {
      this.vaultChanged(file.path, file);
      if (file.path === place("scope")) { void this.loadScope().then(() => this.schedule()).catch(e => this.fail(e)); return; }
      if (this.allowedSource(file.path)) this.schedule();
    }));
    this.plugin.registerEvent(this.app.vault.on("modify", file => {
      this.boardFileChanged(file.path);
      if (file.path === place("scope")) { void this.loadScope().then(() => this.schedule()).catch(e => this.fail(e)); return; }
      if (this.allowedSource(file.path) || file.path === this.scope.rosterSource) this.schedule();
    }));
    this.plugin.registerEvent(this.app.vault.on("delete", file => {
      this.vaultChanged(file.path, file, { removed: true }); this.storeEntryRemoved(file.path, file);
      if (file.path === place("scope")) { this.scopeLoaded = false; this.scopeError = "Shared scope settings were removed. Restore and review them before scanning."; this.fail(new Error(this.scopeError)); return; }
      if (this.dropSource(file.path, "", file) || this.allowedSource(file.path)) this.schedule();
    }));
    this.plugin.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      this.vaultChanged(file.path, file); this.vaultChanged(oldPath, file); this.storeEntryRemoved(oldPath, file);
      if (oldPath === place("scope") || file.path === place("scope")) { void this.loadScope().then(() => this.schedule()).catch(e => this.fail(e)); return; }
      if (hiddenPath(oldPath) && hiddenPath(file.path)) return;
      if ((!this.couldHoldSources(file.path, file) && !this.couldHoldSources(oldPath, file)) || (inStore(oldPath) && inStore(file.path))) return;
      if (validLogin(this.actor)) this.scheduleRepair();
      if (this.allowedSource(Array.isArray(file.children) ? `${file.path}/orbit-scope-probe.md` : file.path)) { this.schedule(); return; }
      if (this.dropSource(oldPath, file.path, file)) this.schedule();
    }));
    this.plugin.registerEvent(this.app.workspace.on("orbit-sync:pulled", detail => this.pulled(detail)));
    this.plugin.registerEvent(this.app.workspace.on("orbit-identity:lifecycle", () => { if (!this.disposed) this.schedule(); }));
    this.plugin.registerEvent(this.app.workspace.on("orbit-moves:changed", () => {
      if (this.disposed) return;
      this.movesSeen++;
      const changed = this.relationChanges();
      if (changed.length) this.publish({ records: { changed, removed: [], headsOnly: [] }, paths: [...new Set(changed.map(id => this.records.get(id)?.source?.path).filter(Boolean))] });
      if (validLogin(this.actor)) this.scheduleRepair();
    }));
  }
  pulled(detail) {
    if (this.disposed || !detail || typeof detail !== "object") return;
    if (["added", "modified", "deleted", "changed"].some(key => Array.isArray(detail[key]) && detail[key].some(historyPath))) this.historyStore.invalidate?.();
    const named = ["added", "modified", "deleted"].flatMap(key => Array.isArray(detail[key]) ? detail[key] : []).filter(path => typeof path === "string" && /\.md$/i.test(path));
    if (!named.length) return;
    for (const path of named) this.forcedPaths.add(path);
    this.scanNow();
  }
  couldHoldSources(path, file = null) {
    const name = String(path).slice(String(path).lastIndexOf("/") + 1);
    return Array.isArray(file?.children) || /\.md$/i.test(name) || (typeof file?.extension !== "string" && !name.includes("."));
  }
  vaultChanged(path, file = null, { removed = false } = {}) {
    if (typeof path === "string" && !inStore(path) && !hiddenPath(path) && this.couldHoldSources(path, file)) this.vaultGeneration++;
    if (historyPath(path)) {
      if (removed) this.historyStore.invalidate?.();
      else this.historyStore.invalidate?.(path);
    }
    this.boardFileChanged(path);
  }
  storeEntryRemoved(path, file = null) {
    if (typeof path === "string" && inStore(path) && (Array.isArray(file?.children) || /(^|\/)README\.md$/i.test(path) || !path.slice(path.lastIndexOf("/") + 1).includes("."))) this.storeReadyFor = "";
  }
  dropSource(oldPath, newPath = "", file = null) {
    if (typeof oldPath !== "string" || !oldPath || hiddenPath(oldPath) || !this.couldHoldSources(oldPath, file)) return false;
    const gone = path => within(path, oldPath);
    this.movedPaths?.add(oldPath);
    const paths = [...new Set([...this.files.keys(), ...this.documents.keys()])].filter(gone);
    const ids = [...this.records.values()].filter(record => gone(record.source.path)).map(record => record.id);
    if (!paths.length && !ids.length) return false;
    if (newPath && archivedPath(newPath, this.app)) {
      for (const path of paths) this.archivedMoves.add(path);
      for (const id of ids) this.archivedIds.add(id);
    }
    const dropped = new Map(ids.map(id => [id, this.records.get(id)])), derivedBefore = new Map();
    for (const record of this.records.values()) if (!dropped.has(record.id)) derivedBefore.set(record, derivedKey(record));
    for (const id of ids) this.records.delete(id);
    for (const path of paths) { this.files.delete(path); this.documents.delete(path); }
    for (const path of [...this.quarantine.keys()]) if (gone(path)) this.quarantine.delete(path);
    linkChildren([...this.records.values()]);
    for (const record of this.records.values()) if (Array.isArray(record.relatedIds) && record.relatedIds.length) {
      record.relatedIds = record.relatedIds.filter(refId => !this.archivedIds.has(refId) && !this.deletedIds.has(refId) && !this.records.get(refId)?.values?.archived);
    }
    this.stateKey = ""; this.lastCleanScan = null; this.queryCache = null;
    const delta = { changed: [...derivedBefore].filter(([record, key]) => derivedKey(record) !== key).map(([record]) => record.id), removed: ids, headsOnly: [] };
    this.publish({ records: delta, documents: { changed: [], removed: paths }, paths: contentPaths(delta, dropped, this.records) });
    return true;
  }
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
  sourceDeleted(path) {
    if (typeof path !== "string" || !path || this.app.vault.getAbstractFileByPath(path)) return false;
    try { const lifecycle = this.plugin.lifecycle || this.plugin.api?.documentLifecycle; return lifecycle?.status?.(path)?.state === "deleted"; } catch { return false; }
  }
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
      if (added && this.stateKey) this.publish({ archived: true });
    } catch (error) { this.plugin.logger?.warn?.("history.removed-items-failed", { error: error?.name || "Error" }); }
  }
  fail(error) { this.diagnostics = [error.message]; this.publish(); }
  schedule() {
    if (this.disposed) return;
    const now = Date.now();
    if (!this.timer) this.scanWaitStarted = now;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; this.scanWaitStarted = 0; void this.scan().catch(e => this.fail(e)); }, Math.max(0, Math.min(SCAN_DEBOUNCE_MS, this.scanWaitStarted + SCAN_MAX_WAIT_MS - now)));
    this.timer?.unref?.();
  }
  scanNow() {
    if (this.disposed) return;
    clearTimeout(this.timer); this.timer = null; this.scanWaitStarted = 0;
    void this.scan().catch(e => this.fail(e));
  }
  loadScope() {
    const load = (this.scopeLoading || Promise.resolve()).catch(() => {}).then(() => this.readScope());
    const settle = () => { if (this.scopeLoading === load) this.scopeLoading = null; };
    this.scopeLoading = load;
    load.then(settle, settle);
    return load;
  }
  async readScope() {
    if (!this.scopeLoaded) this.scopeError = "Shared scope is being validated; wait before scanning or writing.";
    try {
      const path = place("scope"); assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), path);
      const exists = await this.app.vault.adapter.exists(path);
      if (!exists && this.scopeConfigured) throw new Error("Settings disappeared. Restore the reviewed scope.");
      const next = exists ? validateScope(JSON.parse(await this.app.vault.adapter.read(path))) : clone(DEFAULT_SCOPE);
      const moved = JSON.stringify(this.scope) !== JSON.stringify(next), recovered = !this.scopeLoaded;
      this.scope = next; this.scopeConfigured = exists; this.scopeLoaded = true; this.scopeError = "";
      if (moved || recovered) this.scopeLoad = (this.scopeLoad || 0) + 1;
      if (moved) this.app.workspace.trigger("orbit-reviews:changed");
    } catch (error) {
      this.scopeLoaded = false; this.scopeLoad = (this.scopeLoad || 0) + 1;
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
    const layout = currentLayout(), root = storeRoot(), ready = `${layout}\0${root}`;
    if (this.storeReadyFor === ready) return;
    for (const folder of readmeFolders(layout)) {
      await this.ensureFolder(folder);
      const path = `${folder}/README.md`;
      if (folder === root && !await this.app.vault.adapter.exists(path)) {
        await this.app.vault.create(path, `${serialize({ added: todayIso(), updated: todayIso() })}\n${storeReadme(layout, root, folder)}`);
      }
    }
    this.storeReadyFor = ready;
  }
  async mirrorLegacy() {
    this.assertWrite(); const adapter = this.app.vault.adapter;
    if (!await adapter.exists(LEGACY_ROOT)) return;
    await this.plugin.journal.load(); this.assertWrite();
    const listing = await adapter.list(LEGACY_ROOT);
    for (const oldPath of listing.files.filter(p => /\/[0-9a-f-]{36}\.json$/.test(p))) {
      assertPhysicalPath(adapter.getBasePath?.(), oldPath, { allowHiddenRoots: [".orbit-collab"] });
      const raw = await adapter.read(oldPath); let at = ""; try { at = JSON.parse(raw).at; } catch {}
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
    if (hasConflictMarkers(raw)) throw new Error("Resolve roster source conflicts before refreshing members.");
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
    if (this.scopeLoading) await this.scopeLoading.catch(() => {});
    if (this.scopeError) throw new Error(this.scopeError);
    if (this.plugin.settingsTrusted === false) throw new Error("Local exclusions are unavailable; scanning is stopped.");
    const generation = this.scopeLoad || 0;
    const scopeChanged = () => Boolean(this.scopeError) || generation !== (this.scopeLoad || 0);
    const checkScope = () => { if (scopeChanged()) throw new Error(this.scopeError || "Watched scope changed during scanning. Refresh before continuing."); };
    const moved = this.movedPaths = new Set(), left = path => [...moved].some(prefix => within(path, prefix));
    await this.syncRoster(); checkScope();
    const sourceFiles = this.app.vault.getMarkdownFiles().filter(file => this.allowedSource(file.path));
    if (sourceFiles.length > this.scope.maxFiles) throw new Error("Watched scope exceeds 5000 notes. Narrow the folders before scanning.");
    const fileRank = path => isLiveTaskPath(path) ? 0 : isRolledTaskPath(path) ? 2 : 1;
    this.orderSources(sourceFiles, fileRank);
    const members = this.members(), context = this.parseContext(members), layout = this.layoutContext(), parsed = this.parsed ||= new Map();
    const fits = parse => parse?.context === context || parse?.context === layout;
    const listedPaths = new Set(sourceFiles.map(file => file.path)), forced = new Set(this.forcedPaths), goneBefore = this.goneOnDisk;
    this.goneOnDisk = new Set();
    let parseChanged = false, rescan = false;
    const leftOnDisk = path => { moved.add(path); this.goneOnDisk.add(path); if (!goneBefore.has(path)) rescan = true; };
    for (const path of [...parsed.keys()]) if (!listedPaths.has(path)) { parsed.delete(path); parseChanged = true; }
    for (const path of [...this.writtenParses.keys()]) if (!listedPaths.has(path)) this.writtenParses.delete(path);
    const results = new Array(sourceFiles.length), failed = new Map(), misses = [];
    for (let index = 0; index < sourceFiles.length; index++) {
      if (this.disposed) return;
      checkScope();
      const file = sourceFiles[index], listed = file.path;
      try {
        if (file.stat.size > this.scope.maxFileBytes) throw new Error("Source exceeds 1 MiB; narrow or split it.");
        const path = file.path;
        const stampOf = () => Number.isFinite(file.stat?.mtime) && file.stat.mtime > 0 ? `${file.stat.size}:${file.stat.mtime}:${file.stat.ctime}` : null;
        const stamp = stampOf(), earlier = parsed.get(path) || null;
        const parse = stamp && earlier?.stamp === stamp && fits(earlier) && !forced.has(path) ? earlier : null;
        if (!parse) {
          parsed.delete(path);
          misses.push({ index, file, path, listed, stamp, stampOf, earlier });
        } else {
          if (this.app.vault.getAbstractFileByPath(path) !== file) throw new Error("Source moved or was replaced during scanning; refresh the scope.");
          if (parse.document.file !== file) parse.document = { ...parse.document, file };
          if (isPersonalTaskPath(path)) this.personalPaths.add(path);
          results[index] = { path, parse };
        }
      } catch (e) {
        if (scopeChanged()) throw e;
        parsed.delete(listed);
        if (!this.app.vault.getAbstractFileByPath(listed)) leftOnDisk(listed);
        else if (!left(listed)) failed.set(listed, { stage: "parse", message: e.message });
      }
    }
    for (let at = 0; at < misses.length; at += SCAN_BATCH) {
      if (this.disposed) return;
      checkScope();
      let scopeError = null;
      await Promise.all(misses.slice(at, at + SCAN_BATCH).map(async ({ index, file, path, listed, stamp, stampOf, earlier }) => {
        try {
          const raw = await this.app.vault.read(file); checkScope();
          if (file.path !== path || this.app.vault.getAbstractFileByPath(path) !== file || !this.allowedSource(path)) throw new Error("Source moved or was replaced during scanning; refresh the scope.");
          if (Buffer.byteLength(raw, "utf8") > this.scope.maxFileBytes) throw new Error("Source exceeds 1 MiB; narrow or split it.");
          const rawHash = digest(raw);
          const parse = earlier?.signature === rawHash && fits(earlier) ? this.reusedParse(earlier, stamp, file) : this.parseSource(path, raw, rawHash, { stamp, file, context, layout, members });
          if (stamp && stampOf() === stamp) { parsed.set(path, parse); parseChanged = true; }
          if (isPersonalTaskPath(path)) this.personalPaths.add(path);
          results[index] = { path, parse };
        } catch (e) {
          if (scopeChanged()) scopeError = scopeError || e;
          else {
            parsed.delete(listed);
            if (await this.goneFromDisk(listed, e)) leftOnDisk(listed);
            else if (!left(listed)) failed.set(listed, { stage: "parse", message: e.message });
          }
        }
      }));
      if (scopeError) throw scopeError;
      checkScope();
    }
    const entries = results.filter(Boolean);
    const keyOf = () => digest(`${context}\0${entries.filter(entry => !failed.has(entry.path) && !left(entry.path)).map(entry => `${entry.path}\0${entry.parse.signature}`).join("\0")}\0\0${
      [...failed].filter(([path]) => !left(path)).map(([path, problem]) => `${path}\0${problem.message}\0${this.files.get(path) || ""}`).join("\0")}`);
    let journalRevision; try { journalRevision = this.plugin.journal.revision?.(); } catch { journalRevision = undefined; }
    const listingHeld = !failed.size && !this.quarantine.size && !moved.size && journalRevision !== undefined && journalRevision === this.journalSeen && Boolean(this.stateKey)
      && this.lastCleanScan?.context === context && this.lastCleanScan.entries.length === entries.length;
    const proseOnly = listingHeld ? this.proseOnlyEntries(entries) : null;
    const same = proseOnly?.length === 0 || (!failed.size && !this.quarantine.size && journalRevision !== undefined && journalRevision === this.journalSeen && keyOf() === this.stateKey);
    let change = {};
    if (!same && proseOnly?.length) change = this.applyProseOnly(proseOnly, entries, context, keyOf);
    else if (!same) {
      const next = new Map(), signatures = new Map(), documents = new Map();
      const quarantine = (path, stage, message) => {
        failed.set(path, { stage, message });
        for (const [id, record] of next) if (record.source.path === path) next.delete(id);
        for (const record of this.records.values()) if (record.source.path === path && !next.has(record.id)) next.set(record.id, record);
        if (this.files.has(path)) signatures.set(path, this.files.get(path)); else signatures.delete(path);
        if (this.documents.has(path)) documents.set(path, this.documents.get(path)); else documents.delete(path);
      };
      for (const { path, parse } of entries) {
        const clash = parse.records.find(record => next.has(record.id));
        if (clash) { failed.set(path, { stage: "duplicate-id", message: `Duplicate task/block ID ${clash.id}. Keep both sources and resolve the ID before editing.` }); continue; }
        for (const record of parse.records) next.set(record.id, record);
        if (next.size > 10000) throw new Error("More than 10000 indexed items; narrow the watched folders.");
        signatures.set(path, parse.signature); documents.set(path, parse.document);
      }
      for (const [path, problem] of [...failed]) quarantine(path, problem.stage, problem.message);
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
      for (const path of [...this.quarantine.keys()]) if (!failed.has(path)) this.quarantine.delete(path);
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
          if (!canEdit(record, this.actor, { admin: false }) || this.accessDenied(this.accessVerdict("edit", record.source.path, { doc: this.accessDoc(documents.get(record.source.path)), actor: this.actor }))) continue;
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
      const key = keyOf(), since = new Date().toISOString();
      const previous = this.records, previousDocuments = this.documents, derivedBefore = new Map();
      for (const record of next.values()) if (previous.get(record.id) === record) derivedBefore.set(record, derivedKey(record));
      for (const [record, depth] of depths) if (next.get(record.id) === record) { record.depth = depth; record.parentId = record.values.parentId || ""; }
      linkChildren([...next.values()]);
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
      const named = this.publishedLayout === layout && this.publishedGeneration === generation, delta = named ? recordsDelta(previous, next, derivedBefore) : null;
      change = { records: delta, documents: named ? documentsDelta(previousDocuments, documents) : null, paths: delta ? contentPaths(delta, previous, next) : null, verified: this.restored };
      this.publishedLayout = layout; this.publishedGeneration = generation; this.restored = false;
      this.quarantine = new Map([...failed].map(([path, problem]) => [path, { stage: problem.stage, message: problem.message, since: this.quarantine.get(path)?.since || since }]));
      for (const id of [...this.archivedIds]) if (next.has(id)) { this.archivedIds.delete(id); this.deletedIds.delete(id); this.recorded.archived.delete(id); this.recorded.deleted.delete(id); }
      this.relationRowsShown = this.relationRows();
      const titles = stable([...new Set([...next.values()].filter(record => record.source.personal && record.values.parentId).map(record => record.values.parentId))].sort().map(id => [id, next.get(id)?.values.title ?? null]));
      const ownLive = validLogin(this.actor) ? [...documents.keys()].find(p => isLiveTaskPath(p) && documents.get(p)?.values.owner === this.actor && !failed.has(p)) : "";
      const needsOwnRepair = validLogin(this.actor) && [...next.values()].some(record => record.source.personal && documents.get(record.source.path)?.values.owner === this.actor
        && canEdit(record, this.actor, { admin: false }) && this.needsRepair(record.values, record.source.text, record.source.path, next.get(record.values.parentId)?.values.title));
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
      if (validLogin(this.actor) && [...next.values()].some(record => record.source.personal && isRolledTaskPath(record.source.path) && !["done", "canceled"].includes(record.values.status)
        && documents.get(record.source.path)?.values.owner === this.actor)) this.scheduleRepair();
    }
    this.diagnostics = [];
    this.publish(change);
    for (const path of forced) this.forcedPaths.delete(path);
    if (parseChanged) this.sourceCacheChanged();
    const recordsHeld = same || change.records === EMPTY_RECORDS_DELTA;
    if (this.actor && (!recordsHeld || !this.settled || this.flushPlan)) this.schedulePersist();
    if (rescan) this.schedule();
  }
  orderSources(files, rank) {
    const previous = this.sourceOrder;
    if (previous?.length === files.length) {
      const byPath = new Map(files.map(file => [file.path, file]));
      if (byPath.size === previous.length && previous.every(path => byPath.has(path))) {
        for (let index = 0; index < previous.length; index++) files[index] = byPath.get(previous[index]);
        return files;
      }
    }
    files.sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
    this.sourceOrder = files.map(file => file.path);
    return files;
  }
  parseContext(members = this.members()) { return `${currentLayout()}\0${JSON.stringify(members)}`; }
  layoutContext() { return `${currentLayout()}`; }
  reusedParse(earlier, stamp, file) {
    earlier.stamp = stamp;
    if (earlier.document.file !== file) earlier.document = { ...earlier.document, file };
    return earlier;
  }
  parseSource(path, raw, rawHash, { stamp, file, context, layout, members }) {
    const lfHash = raw.includes("\r\n") || raw.charCodeAt(0) === 0xFEFF ? digest(raw.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "")) : rawHash;
    let cachedYaml, yamlParsed = false;
    const onceParseYaml = text => (yamlParsed ? cachedYaml : (yamlParsed = true, cachedYaml = parseYaml(text)));
    const fm = splitFrontmatter(raw, onceParseYaml).properties;
    const documentKey = fm.orbit_document_id || "";
    if (documentKey && !TASK_ID.test(documentKey)) throw new Error("Invalid orbit_document_id; review the source identity.");
    const records = this.takeWrittenParse(path, rawHash, context) || scanMarkdown(path, raw, onceParseYaml, members, { documentHash: rawHash, editorHash: lfHash });
    return { stamp, records, document: { ...this.documentSnapshot(path, raw, { fm, documentHash: rawHash, editorHash: lfHash }), documentKey, file }, signature: rawHash, context: namesPeople(raw) ? context : layout };
  }
  takeWrittenParse(path, hash, context) {
    const written = this.writtenParses.get(path);
    if (!written) return null;
    this.writtenParses.delete(path);
    return written.hash === hash && written.context === context ? written.records : null;
  }
  rememberWrittenParse(path, text, records, members) {
    this.writtenParses.set(path, { hash: digest(text), context: this.parseContext(members), records });
    return records;
  }
  parsedRecords(path, raw, rawHash = digest(raw), members = this.members()) {
    const cached = this.parsed?.get(path);
    if (cached && cached.signature === rawHash && (cached.context === this.parseContext(members) || cached.context === this.layoutContext())) return cached.records;
    return scanMarkdown(path, raw, parseYaml, members);
  }
  async goneFromDisk(path, error) {
    if (error?.code === "ENOENT" || !this.app.vault.getAbstractFileByPath(path)) return true;
    try { return !(await this.app.vault.adapter.exists(path)); } catch { return false; }
  }
  proseOnlyEntries(entries) {
    const before = this.lastCleanScan.entries, changed = [];
    for (let index = 0; index < entries.length; index++) {
      const now = entries[index], was = before[index];
      if (now.path !== was.path) return null;
      if (now.parse === was.parse) continue;
      if (now.parse.records.length || was.parse.records.length) return null;
      changed.push(now);
    }
    return changed;
  }
  applyProseOnly(changedEntries, entries, context, keyOf) {
    const documents = [];
    for (const { path, parse } of changedEntries) {
      const before = this.documents.get(path);
      if (!before || !sameDocument(before, parse.document)) documents.push(path);
      this.files.set(path, parse.signature); this.documents.set(path, parse.document);
    }
    this.stateKey = keyOf(); this.lastCleanScan = { context, entries };
    return { records: EMPTY_RECORDS_DELTA, documents: { changed: documents, removed: [] }, paths: [] };
  }
  async persistIndex() {
    const actor = this.actor, generation = this.scopeLoad || 0;
    if (this.flushing) await this.flushing.catch(() => {});
    this.assertActor(actor); if (generation !== (this.scopeLoad || 0)) throw new Error("Scope changed before index persistence.");
    let baseline = this.persisted?.observer === actor ? this.persisted : null;
    if (!baseline) baseline = this.persisted = await this.storedIndex(actor);
    if (!baseline) { this.cancelFlush(); return this.commitHistory({ actor, generation }); }
    const plan = this.observation(baseline, this.records);
    if (plan.archived.length || plan.deleted.length) { this.cancelFlush(); return this.commitHistory({ actor, generation }); }
    if (!plan.changed.length) {
      this.cancelFlush();
      if (baseline.items.some(item => Array.isArray(item?.heads))) await this.writeBaseline(actor, new Map(this.records));
      return;
    }
    this.scheduleFlush(actor, generation, plan.signature);
  }
  async storedIndex(actor) {
    const adapter = this.app.vault.adapter, path = this.localIndexPath(actor);
    try {
      if (!await adapter.exists(path)) return null;
      const stored = JSON.parse(await adapter.read(path));
      return stored?.schema === 1 && Array.isArray(stored.items) && stored.observer === actor ? stored : null;
    } catch { return null; }
  }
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
  async writeBaseline(actor, records, { immediate = false } = {}) {
    const snapshot = this.buildBaseline(actor, records);
    this.persisted = JSON.parse(JSON.stringify(snapshot));
    this.carryProjections(this.persisted.items, records);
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
  carryProjections(items, records) {
    let index = 0;
    for (const record of records.values()) {
      const known = this.projections.get(record), item = items[index++];
      if (known && item?.id === record.id) this.projections.set(item, known);
    }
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
  observation(baseline, records) {
    if (this.baselineView?.snapshot !== baseline) this.baselineView = { snapshot: baseline, items: new Map(baseline.items.filter(item => typeof item?.id === "string").map(item => [item.id, item])) };
    const oldItems = this.baselineView.items, newItems = records;
    const before = id => oldItems.has(id) ? this.projection(oldItems.get(id)) : null, after = id => newItems.has(id) ? this.projection(newItems.get(id)) : null;
    const changed = [];
    for (const id of oldItems.keys()) if (!newItems.has(id) || before(id).text !== after(id).text) changed.push(id);
    for (const id of newItems.keys()) if (!oldItems.has(id)) changed.push(id);
    const archived = changed.filter(id => !newItems.has(id) && ((this.archivedIds.has(id) && !this.deletedIds.has(id)) || this.movedToArchive(oldItems.get(id)?.source?.path)));
    const archivedSet = new Set(archived);
    const deleted = changed.filter(id => !newItems.has(id) && !archivedSet.has(id) && (this.deletedIds.has(id) || this.sourceDeleted(oldItems.get(id)?.source?.path)));
    const removed = new Set([...archived, ...deleted]);
    for (const id of removed) if (!this.archivedIds.has(id)) { this.archivedIds.add(id); this.removalsLearned = true; }
    for (const id of deleted) if (!this.deletedIds.has(id)) { this.deletedIds.add(id); this.removalsLearned = true; }
    const rest = changed.filter(id => !removed.has(id));
    return { oldItems, newItems, archived, deleted, changed: rest, before, after, signature: stable(rest.map(id => [id, after(id)?.text ?? null])) };
  }
  async commitHistory({ actor, generation, final = false }) {
    const unloading = () => final || this.disposed || this.plugin.disposed;
    const check = () => {
      if (!unloading()) this.assertActor(actor);
      else if (this.plugin.settingsTrusted === false || this.scopeError || !validLogin(actor) || this.plugin.journal.errors().length) throw new Error("Collaboration data is not writable; the history flush stopped.");
      if (generation !== (this.scopeLoad || 0)) throw new Error("Scope changed before index persistence.");
    };
    check();
    const stored = await this.storedIndex(actor); check();
    const memory = this.persisted?.observer === actor ? this.persisted : null;
    const baseline = !memory || (stored && String(stored.observedAt) > String(memory.observedAt)) ? stored : memory;
    const records = new Map(this.records);
    if (!baseline) { await this.writeBaseline(actor, records, { immediate: true }); return; }
    const plan = this.observation(baseline, records);
    if (!plan.changed.length && !plan.archived.length && !plan.deleted.length) { this.persisted = baseline; return; }
    if (!unloading()) { await this.ensureStore(); check(); }
    const sameId = id => plan.oldItems.has(id) && plan.newItems.has(id), stableItem = id => (plan.oldItems.get(id) || plan.newItems.get(id))?.source?.stable !== false;
    let kept = plan.changed.filter(id => (sameId(id) || stableItem(id)) && !this.explained.has(id) && involved(plan.oldItems.get(id), plan.newItems.get(id), actor));
    const writes = [];
    const pairs = new Map(kept.filter(sameId).map(id => [id, changedPair(plan.before(id).item, plan.after(id).item)]));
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
    const archived = plan.archived.filter(id => !this.recorded.archived.has(id)), deleted = plan.deleted.filter(id => !this.recorded.deleted.has(id));
    if (archived.length) writes.push({ action: "moved-to-archive", actor: null, ids: archived, note: "Observed sources moving into an archive; their records left the live index." });
    if (deleted.length) writes.push({ action: "source-deleted", actor: null, ids: deleted, note: "Observed sources deleted on the shared branch; their records left the live index and count as archived." });
    for (const record of writes) { check(); await this.appendHistory(actor, record, check); }
    for (const id of archived) this.recorded.archived.add(id);
    for (const id of deleted) this.recorded.deleted.add(id);
    check(); await this.writeBaseline(actor, records, { immediate: unloading() });
    const changed = new Set(plan.changed);
    for (const [id, flush] of this.explained) if (changed.has(id) || flush < this.flushes) this.explained.delete(id);
    this.flushes++;
  }
  scheduleFlush(actor, generation, signature) {
    const pending = this.flushPlan, same = pending?.actor === actor && pending.generation === generation;
    if (same && pending.signature === signature) return;
    const now = Date.now(), first = same ? pending.first : now;
    clearTimeout(pending?.timer);
    const plan = { actor, generation, signature, first, timer: null };
    plan.timer = setTimeout(() => { void this.flushHistory({ plan }).catch(error => this.historyFailed(error)); }, Math.max(0, Math.min(FLUSH_DELAY_MS, first + FLUSH_MAX_MS - now)));
    plan.timer?.unref?.();
    this.flushPlan = plan;
  }
  cancelFlush() { clearTimeout(this.flushPlan?.timer); this.flushPlan = null; }
  async flushHistory({ final = false, plan: expected = null } = {}) {
    if (expected && this.flushPlan !== expected) return;
    await this.quiet();
    const plan = this.flushPlan;
    if (!plan || (expected && plan !== expected)) return;
    this.cancelFlush();
    if (plan.generation !== (this.scopeLoad || 0) || (!final && !this.disposed && this.actor !== plan.actor)) return;
    this.flushing = this.commitHistory({ actor: plan.actor, generation: plan.generation, final }).then(() => this.announceRemovals()).finally(() => { this.flushing = null; });
    return this.flushing;
  }
  historyFailed(error) { this.settled = false; this.persistenceFailed(error); }
  schedulePersist() {
    if (this.persistQueued || this.disposed) return this.persisting;
    this.persistQueued = true;
    const run = (this.persisting || Promise.resolve()).then(async () => {
      this.persistQueued = false;
      if (this.disposed || !this.actor) return;
      try { await this.persistIndex(); this.settled = true; this.persistenceRecovered(); }
      catch (error) { this.settled = false; this.persistenceFailed(error); }
      this.announceRemovals();
    });
    const settle = () => { if (this.persisting === run) this.persisting = null; };
    this.persisting = run;
    run.then(settle, settle);
    return run;
  }
  persistenceFailed(error) {
    if (this.disposed) return;
    const issue = error?.message || String(error);
    this.plugin.logger?.warn?.("workspace.persist-failed", { error: issue });
    this.persistFailures++;
    clearTimeout(this.persistRetryTimer);
    this.persistRetryTimer = setTimeout(() => { this.persistRetryTimer = null; void this.schedulePersist(); }, Math.min(PERSIST_RETRY_MAX_MS, PERSIST_RETRY_MS * 2 ** Math.min(this.persistFailures - 1, 8)));
    this.persistRetryTimer?.unref?.();
    if (issue !== this.persistenceIssue) { this.persistenceIssue = issue; this.publish(); }
  }
  persistenceRecovered() {
    this.persistFailures = 0; clearTimeout(this.persistRetryTimer); this.persistRetryTimer = null;
    if (this.persistenceIssue) { this.persistenceIssue = ""; this.publish(); }
  }
  announceRemovals() { if (this.removalsLearned && !this.disposed) { this.removalsLearned = false; this.publish({ archived: true }); } }
  findRecord(test) { for (const record of this.records.values()) if (test(record)) return this.view(record); return null; }
  async quiet() { while (this.running || this.persisting || this.flushing) await (this.running || this.persisting || this.flushing).catch(() => {}); }
  async indexReady() {
    if (!this.restored || this.disposed) return;
    if (!this.startRequested) throw new Error("Orbit Identity has not finished reading the workspace. Retry, or check Orbit Identity's status in the status bar.");
    await this.scan();
    if (this.restored) this.assertWrite();
  }
  sourceCachePath() { return this.localFile("index/sources.cache.json"); }
  sourceCacheIdentity(layout) {
    const build = typeof this.plugin.suiteBuild === "function" ? this.plugin.suiteBuild() : this.plugin.manifest?.version || "";
    return digest(`${SOURCE_CACHE_SCHEMA}\0${build}\0${layout}`);
  }
  async restoreSources() {
    if (this.records.size || this.stateKey || this.disposed) return false;
    const adapter = this.app.vault.adapter, path = this.sourceCachePath(), layout = this.layoutContext();
    let stored = null;
    try { if (await adapter.exists(path)) stored = JSON.parse(await adapter.read(path)); } catch { stored = null; }
    if (stored?.schema !== SOURCE_CACHE_SCHEMA || stored.identity !== this.sourceCacheIdentity(layout) || typeof stored.context !== "string" || !Array.isArray(stored.entries)) return false;
    if (this.records.size || this.stateKey || this.disposed) return false;
    const parsed = this.parsed ||= new Map(), next = new Map(), documents = new Map(), files = new Map();
    const restorable = (record, path) => Boolean(record) && typeof record === "object" && typeof record.id === "string" && record.id && record.source?.path === path && Boolean(record.values) && typeof record.values === "object";
    for (const entry of stored.entries) {
      if (!Array.isArray(entry) || entry.length !== 6) continue;
      const [path, stamp, signature, records, document, namesMembers] = entry;
      if (typeof path !== "string" || typeof stamp !== "string" || typeof signature !== "string" || !Array.isArray(records) || !document || typeof document !== "object" || parsed.has(path)) continue;
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile) || !this.allowedSource(path) || records.some(record => !restorable(record, path) || next.has(record.id))) continue;
      const parse = { stamp, records, document: { ...document, file }, signature, context: namesMembers ? stored.context : layout };
      parsed.set(path, parse);
      for (const record of records) next.set(record.id, record);
      files.set(path, signature); documents.set(path, parse.document);
      if (isPersonalTaskPath(path)) this.personalPaths.add(path);
    }
    if (!documents.size) return false;
    linkChildren([...next.values()]);
    this.records = next; this.files = files; this.documents = documents; this.queryCache = null; this.restored = true;
    this.publishedLayout = layout; this.publishedGeneration = this.scopeLoad || 0;
    this.relationRowsShown = this.relationRows();
    this.plugin.logger?.info?.("workspace.restored", { notes: documents.size, items: next.size });
    this.publish({ records: null, documents: null, restored: true });
    return true;
  }
  sourceCacheChanged() {
    this.sourceCacheDirty = true;
    if (this.disposed) return;
    const now = Date.now();
    if (!this.sourceCacheTimer) this.sourceCacheSince = now;
    clearTimeout(this.sourceCacheTimer);
    this.sourceCacheTimer = setTimeout(() => { this.sourceCacheTimer = null; void this.writeSourceCache(); }, Math.max(0, Math.min(SOURCE_CACHE_WRITE_MS, this.sourceCacheSince + SOURCE_CACHE_MAX_WAIT_MS - now)));
    this.sourceCacheTimer?.unref?.();
  }
  async forgetSourceCache() {
    clearTimeout(this.sourceCacheTimer);
    this.sourceCacheTimer = null;
    this.sourceCacheDirty = false;
    this.parsed = new Map();
    await this.sourceCacheWrite;
    const adapter = this.app.vault.adapter, path = this.sourceCachePath();
    try { if (await adapter.exists(path)) await adapter.remove(path); }
    catch (error) { this.plugin.logger?.warn?.("workspace.source-cache-forget-failed", { error: error?.name || "Error" }); }
  }
  writeSourceCache() {
    if (!this.sourceCacheDirty || !this.parsed || !this.publishedLayout) return this.sourceCacheWrite || Promise.resolve();
    this.sourceCacheDirty = false;
    const layout = this.layoutContext(), context = this.parseContext(), entries = [];
    for (const [path, parse] of this.parsed) {
      if ((parse.context !== context && parse.context !== layout) || this.quarantine.has(path) || typeof parse.stamp !== "string") continue;
      const records = parse.records.map(record => ({ ...record, childIds: undefined, progress: undefined, relatedIds: undefined }));
      const { values, assignees, source, documentKey } = parse.document;
      entries.push([path, parse.stamp, parse.signature, records, { values, assignees, source, documentKey }, parse.context === layout ? 0 : 1]);
    }
    const text = `${JSON.stringify({ schema: SOURCE_CACHE_SCHEMA, identity: this.sourceCacheIdentity(layout), context, entries })}\n`;
    if (Buffer.byteLength(text, "utf8") > SOURCE_CACHE_MAX_BYTES) { this.plugin.logger?.warn?.("workspace.source-cache-too-large", { notes: entries.length }); return this.sourceCacheWrite || Promise.resolve(); }
    const adapter = this.app.vault.adapter, path = this.sourceCachePath(), folder = path.slice(0, path.lastIndexOf("/"));
    const run = (this.sourceCacheWrite || Promise.resolve()).then(async () => {
      if (typeof adapter.mkdir === "function" && !await adapter.exists(folder)) await adapter.mkdir(folder);
      await adapter.write(path, text);
    }).catch(error => { this.sourceCacheDirty = true; this.plugin.logger?.warn?.("workspace.source-cache-failed", { error: error?.name || "Error" }); });
    const settle = () => { if (this.sourceCacheWrite === run) this.sourceCacheWrite = null; };
    this.sourceCacheWrite = run;
    run.then(settle, settle);
    return run;
  }
  async audit(data) {
    this.assertWrite(); const observer = this.actor;
    const id = await this.appendHistory(observer, data, () => this.assertActor(observer));
    if (typeof data.taskId === "string" && /-completed$/.test(data.action || "")) this.explained.set(data.taskId, this.flushes);
    return id;
  }
  async appendHistory(observer, data, check) {
    const adapter = this.app.vault.adapter, id = newId(), record = { schema: 1, id, observedBy: observer, at: new Date().toISOString(), ...data };
    const path = recordAt("history", id, record.at), temporary = `${path}.tmp`, text = `${JSON.stringify(record)}\n`;
    if (await adapter.exists(path) || await adapter.exists(temporary)) throw new Error("History UUID collision; nothing was overwritten.");
    await this.ensureFolder(path.slice(0, path.lastIndexOf("/")));
    check();
    await adapter.write(temporary, text); await adapter.rename(temporary, path);
    this.historyStore.added?.(path, record);
    return id;
  }
  async history(id, limit = 50) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("History limit must be 1–500.");
    return this.historyStore.query(id, limit);
  }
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
    this.packResult = await this.historyStore.pack(actor, { now, check: async () => this.assertActor(actor), prepare: () => this.ensurePackFolder() });
    return this.packResult;
  }
  async idle(actor) { await this.quiet(); this.assertActor(actor); }
  syncApi() {
    const api = this.app.plugins?.plugins?.["orbit-sync"]?.api;
    return typeof api?.pause === "function" && typeof api?.resume === "function" && typeof api?.status === "function" ? api : null;
  }
  async compactHistory({ dryRun = false } = {}) {
    this.assertWrite(); const actor = this.actor;
    await this.idle(actor);
    const run = () => compactHistory(this.historyStore, { dryRun, check: async () => this.assertActor(actor), prepare: () => this.ensurePackFolder() });
    if (dryRun) return run();
    const sync = this.syncApi(); let state = "none";
    if (sync) {
      let held = null; try { held = sync.status()?.paused || null; } catch { held = null; }
      if (held) state = "held";
      else { try { await sync.pause(0); if (sync.status()?.paused) state = "paused"; } catch { state = "none"; } }
    }
    let result;
    try { result = await run(); }
    catch (error) {
      this.plugin.logger?.warn?.("history.compact-failed", { error: error?.name || "Error" });
      throw new Error(state === "paused" ? t("History compaction stopped before it finished: {error} Orbit Sync stays paused so that nothing half-done is shared. Run the compaction again, then resume the sync.", { error: error?.message || String(error) }) : error?.message || String(error));
    }
    if (result.removed || result.packs.length) {
      try { await this.audit({ action: "history-compacted", actor, packs: result.packs, records: result.records, bytes: result.bytes }); }
      catch (error) { this.plugin.logger?.warn?.("history.compact-record-failed", { error: error?.name || "Error" }); }
    }
    if (state === "paused") await sync.resume();
    return { ...result, sync: state };
  }
  async ensurePackFolder() {
    await this.ensureFolder(place("historyPacks"));
  }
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
    if (values.decisionId && values.decisionId !== (before.decisionId || "") && !this.plugin.journal.purged?.has(`decision/${values.decisionId}`) && !this.plugin.journal.isCold?.("decision", values.decisionId)) {
      const decision = this.plugin.journal.get("decision", values.decisionId);
      if (!decision || Object.keys(decision.conflicts).length) throw new Error("The linked decision is missing or conflicted.");
    }
  }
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
    if (typeof this.plugin.extension?.ensureMemberFolders !== "function") throw new Error("Identity member folders are unavailable; reload Identity before creating tasks.");
    const folders = await this.plugin.extension.ensureMemberFolders(login);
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
  taskContext(path, values) { return { path, parent: values.parentId ? this.parentLink(values.parentId) : null }; }
  personalDocument(member) {
    const fm = { added: todayIso(), updated: todayIso(), ...pageProperties(member) };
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
      this.assertActor(actor); await this.readyAccess(); await this.indexReady();
      validateTaskPatch(values); values = clone(values); this.validateRelations(id, values);
      if (!values.title?.trim()) throw new Error("Task title is required.");
      if (!TASK_ID.test(id)) throw new Error("Invalid task ID.");
      if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before creating tasks.");
      const source = options.sourceRecord;
      if (source) await this.verifyCandidate(source, actor);
      const tracked = source && this.findRecord(record => record.source.managed && record.values.sourceId === source.id);
      if (tracked) return tracked;
      if (this.get(id) || this.plugin.journal.get("task", id)) throw new Error("Task already exists; nothing was overwritten.");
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
      const now = new Date().toISOString();
      Object.assign(data, { createdAt: now, createdBy: actor, updatedAt: now, updatedBy: actor });
      if (source) {
        data.sourceId = source.id; data.sourceBlock = source.source.blockId || ""; data.note = source.source.path;
        if (source.source.headingLink && source.source.headingLink.length <= 1024) data.sourceHeading = source.source.headingLink;
      }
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
        const members = this.members();
        this.rememberWrittenParse(path, next, scanMarkdown(path, next, parseYaml, members), members);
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
    const intent = await this.audit({ action: `${action}-intent`, actor, taskId: record.id, patch, path: file.path });
    const runProcess = () => this.app.vault.process(file, raw => {
      this.assertSourceEditor(record, file, writer); beforeWrite();
      const rawHash = digest(raw);
      if (rawHash !== record.source.documentHash) throw new Error("Task note changed; refresh before writing.");
      const liveDoc = this.documentSnapshot(file.path, raw, { documentHash: rawHash });
      this.assertAccess("edit", file.path, { doc: this.accessDoc(liveDoc), actor: writer });
      const members = this.members(), live = this.parsedRecords(file.path, raw, rawHash, members).find(item => item.id === record.id);
      if (!live?.source.managed) throw new Error("Task identity changed.");
      assertCanEdit(live, writer, patch); this.validateRelations(record.id, { ...live.values, ...patch }, live.values);
      if (live.source.personal) {
        assertCanEdit(liveDoc, writer);
        const base = { ...this.staleRelations(live.values, this.metaHints(live.source.text, file.path)), ...patch };
        let next = updatePersonalTask(raw, record.id, base, this.taskContext(file.path, { ...live.values, ...base }));
        if (next !== raw) {
          const write = { ...base, updatedAt: new Date().toISOString(), updatedBy: writer };
          next = updatePersonalTask(raw, record.id, write, this.taskContext(file.path, { ...live.values, ...write }));
        }
        if (Buffer.byteLength(next, "utf8") > this.scope.maxFileBytes) throw new Error("Member task note exceeds 1 MiB.");
        this.rememberWrittenParse(file.path, next, scanMarkdown(file.path, next, parseYaml, members), members); return next;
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
      } catch {}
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
      } catch {}
    }
  }
  updateTask(id, patch, options = {}) { return this.enqueue(() => this._updateTask(id, patch, options)); }
  async _updateTask(id, patch, options = {}) {
    this.assertWrite(); await this.readyAccess(); await this.indexReady(); validateTaskPatch(patch); patch = clone(patch); const actor = this.actor;
    options.beforeWrite?.();
    let record = this.get(id); if (!record) throw new Error("Native task not found; refresh the watched folders.");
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
          const live = this.parsedRecords(file.path, raw).find(item => item.id === id);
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
    assertCanEdit(this.parsedRecords(record.source.path, raw, undefined, members).find(item => item.id === record.id), this.actor, { status });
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
    await this.readyAccess(); await this.indexReady();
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
      const actor = this.actor; this.assertWrite(); await this.readyAccess(); await this.indexReady();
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
        assertCanEdit(this.parsedRecords(file.path, raw).find(item => item.id === id), actor);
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
    const holder = this.findRecord(item => item.source.managed && item.id !== taskId && (item.values.sourceId === id || (item.values.mentions || []).includes(id)));
    if (holder) throw new Error(holder.values.sourceId === id ? "This mention was converted to a task already." : "This mention is linked to another task already. Unlink it there first.");
    return this.updateTask(taskId, { mentions: [...current, id] }, { expectedHeads });
  }
  async promote(id, values, { notes } = {}) {
    values ??= {};
    if (typeof values !== "object" || Array.isArray(values) || Object.keys(values).some(key => !PROMOTE_FIELDS.includes(key))) throw new Error("Unsupported conversion field.");
    this.assertWrite(); let record = this.get(id);
    const tracked = () => this.findRecord(item => item.source.managed && item.values.sourceId === id);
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
  async syncDiscussionProjections() {
    if (this.syncingDiscussions) return this.syncingDiscussions;
    let journalRevision; try { journalRevision = this.plugin.journal.revision?.(); } catch { journalRevision = undefined; }
    const gate = journalRevision === undefined ? null : `${this.actor}\0${journalRevision}\0${this.recordsRevision}`;
    if (gate !== null && gate === this.discussionGate && typeof this.discussionSignature === "string") return;
    const textDigest = record => record.source.hash || digest(record.source.text);
    this.syncingDiscussions = (async () => {
      const actor = this.actor, byTask = new Map();
      for (const record of this.plugin.journal.list("comment")) if (record.values.taskId) {
        if (!byTask.has(record.values.taskId)) byTask.set(record.values.taskId, []);
        byTask.get(record.values.taskId).push([record.id, record.heads]);
      }
      const notes = [...this.records.values()].filter(record => record.source?.personal).map(record => [record.id, textDigest(record)]);
      const signature = JSON.stringify([actor, [...byTask], notes]);
      if (signature === this.discussionSignature) { this.discussionGate = gate; return; }
      this.projectedComments ||= new Map(); let complete = true;
      for (const [id, heads] of byTask) {
        const task = this.records.get(id);
        if (!task?.source.personal || !canEdit(task, actor, { admin: false })) continue;
        if (this.projectedComments.get(id) === JSON.stringify([actor, heads, textDigest(task)])) continue;
        try { const after = await this.syncTaskComments(id); this.projectedComments.set(id, JSON.stringify([actor, heads, after?.source?.text ? textDigest(after) : ""])); }
        catch { complete = false; }
      }
      if (complete) { this.discussionSignature = signature; this.discussionGate = gate; }
    })().finally(() => { this.syncingDiscussions = null; });
    return this.syncingDiscussions;
  }
  syncTaskComments(taskId) {
    const actor = this.actor;
    return this.enqueue(async () => { await this.readyAccess(); await this.indexReady(); for (let attempt = 0; ; attempt++) {
      this.assertActor(actor);
      const record = this.get(taskId) || this.plugin.journal.get("task", taskId);
      if (!record) throw new Error("Task is no longer indexed.");
      if (!record.source?.personal) return record;
      if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before projecting comments.");
      const file = this.app.vault.getAbstractFileByPath(record.source.path);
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
          const members = this.members(), live = this.parsedRecords(file.path, current, undefined, members).find(item => item.id === taskId);
          assertCanEdit(live, actor); assertCanEdit(liveDoc, actor);
          const next = syncComments(current, taskId, this.plugin.journal.list("comment"));
          if (Buffer.byteLength(next, "utf8") > this.scope.maxFileBytes) throw new Error("Member task note exceeds 1 MiB.");
          this.rememberWrittenParse(file.path, next, scanMarkdown(file.path, next, parseYaml, members), members); return next;
        });
        return true;
      });
      if (!changed) return record;
      await this.scan(); return this.get(taskId);
    } });
  }
  scheduleRepair() {
    if (this.disposed) return;
    clearTimeout(this.repairTimer);
    this.repairTimer = setTimeout(() => { this.repairTimer = null; void this.repairRelations().catch(() => {}); }, REPAIR_DELAY_MS);
    this.repairTimer?.unref?.();
  }
  needsRepair(data, text, path, title) { return Boolean(this.staleRelations(data, this.metaHints(text, path))) || staleParentLabel(text, title); }
  async repairRelations() {
    const actor = this.actor;
    if (this.disposed || !validLogin(actor)) return;
    await this.scan();
    return this.enqueue(async () => {
      try { this.assertActor(actor); } catch { return; }
      await this.readyAccess();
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
          this.assertAccess("edit", path, { doc: this.accessDoc(this.documents.get(path)), actor });
          await this.queueEdit(path, () => this.app.vault.process(file, raw => {
            this.assertSourceEditor(record, file, actor);
            if (digest(raw) !== record.source.documentHash) throw new Error("Member task note changed; the next run repairs it.");
            const liveDoc = this.documentSnapshot(path, raw);
            assertCanEdit(liveDoc, actor); this.assertAccess("edit", path, { doc: this.accessDoc(liveDoc), actor });
            let next = raw;
            for (const id of ids) {
              const task = parsePersonalTasks(next)?.tasks.find(item => item.data.id === id);
              if (!task || !this.needsRepair(task.data, task.text, path, title(task.data.parentId))) continue;
              const patch = this.staleRelations(task.data, this.metaHints(task.text, path)) || {};
              next = updatePersonalTask(next, id, patch, this.taskContext(path, { ...task.data, ...patch }));
            }
            if (Buffer.byteLength(next, "utf8") > this.scope.maxFileBytes) throw new Error("Member task note exceeds 1 MiB.");
            const members = this.members();
            this.rememberWrittenParse(path, next, scanMarkdown(path, next, parseYaml, members), members);
            wrote ||= next !== raw;
            return next;
          }));
        } catch {}
      }
      if (wrote) await this.scan();
    }).then(() => this.tidyTaskFiles());
  }
  quarantinedDuplicatePages(live) {
    const folder = live.slice(0, live.lastIndexOf("/") + 1);
    return [...this.quarantine.entries()]
      .filter(([p, q]) => q.stage === "duplicate-id" && isRolledTaskPath(p) && p.startsWith(folder) && !p.slice(folder.length).includes("/"))
      .map(([p]) => p);
  }
  async healRolledDuplicates(actor, live) {
    const pages = this.quarantinedDuplicatePages(live);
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
      } catch {}
    }
    return healed;
  }
  async tidyTaskFiles({ now = Date.now() } = {}) {
    if (this.tidying) return this.tidying;
    this.tidying = (async () => {
      const actor = this.actor;
      if (this.disposed || !validLogin(actor) || this.diagnostics.length || Date.now() < (this.tidyAfter || 0)) return null;
      const span = this.plugin.logger?.span?.("tasks.rollover");
      const result = { returned: 0, rolled: 0, pages: [], failed: 0, skipped: "" };
      let deduplicated = 0;
      try {
        const live = this.ownTaskFile(actor);
        if (!live) { result.skipped = "no-task-file"; return result; }
        const back = this.returnPlan(actor, live);
        const dupPages = this.quarantinedDuplicatePages(live);
        const due = !back.size ? await this.rollDue(actor, live, now) : false;
        if (!back.size && !due && !dupPages.length) { result.skipped = "nothing-due"; return result; }
        if (!back.size && !dupPages.length && !(await this.rollPlan(actor, live, now)).size) { await this.markRolled(actor, now); result.skipped = "nothing-eligible"; return result; }
        const sync = await this.quietSync();
        if (!sync.ok) { result.skipped = sync.reason; this.tidyAfter = Date.now() + ROLL_RETRY_MS; return result; }
        try {
          await this.scan();
          await this.enqueue(async () => {
            this.assertActor(actor);
            if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before moving tasks.");
            deduplicated += await this.healRolledDuplicates(actor, live);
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
  ownTaskFile(actor) {
    const paths = [...this.documents].filter(([path, doc]) => isLiveTaskPath(path) && doc.values.owner === actor && !this.quarantine.has(path)).map(([path]) => path);
    return paths.length === 1 ? paths[0] : "";
  }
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
  async changeTimes(records) {
    let touched = new Map();
    try { touched = await this.historyStore.touched(records.map(record => record.id)); } catch { touched = new Map(); }
    const time = value => { const at = Date.parse(value || ""); return Number.isFinite(at) ? at : 0; };
    return new Map(records.map(record => {
      const rank = Number(record.values.rank), ranked = Number.isFinite(rank) && Math.abs(rank) >= 1e11 ? Math.abs(rank) : 0;
      return [record.id, Math.max(time(record.values.updatedAt), time(record.values.createdAt), ranked, time(touched.get(record.id)))];
    }));
  }
  async rollDue(actor, live, now) {
    if (now - (await this.rolledAt(actor)) < ROLL_EVERY_MS) return false;
    if ((this.app.vault.getAbstractFileByPath(live)?.stat?.size || 0) > ROLL_BYTES) return true;
    const closed = [...this.records.values()].filter(record => record.source.path === live && record.source.personal && ["done", "canceled"].includes(record.values.status));
    if (!closed.length) return false;
    const times = await this.changeTimes(closed);
    return closed.some(record => times.get(record.id) > 0 && times.get(record.id) < now - ROLL_STALE_MS);
  }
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
    } catch {}
  }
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
      if (!refs) return null;
      for (const ref of [...(refs.links || []), ...(refs.embeds || []), ...(refs.frontmatterLinks || [])]) {
        const block = /#\^(orbit-[0-9a-f-]{36})\s*$/.exec(String(ref?.link || ""));
        if (block) linked.add(block[1]);
      }
    }
    return linked;
  }
  async rollPlan(actor, live, now) {
    const plan = new Map(), linked = await this.linkedBlocks(live);
    if (!linked) return plan;
    const all = [...this.records.values()], own = all.filter(record => record.source.path === live && record.source.personal);
    const times = await this.changeTimes(own), children = new Map(), byId = new Map(all.map(record => [record.id, record]));
    for (const record of all) { const parent = record.values?.parentId; if (parent) { if (!children.has(parent)) children.set(parent, []); children.get(parent).push(record); } }
    const settled = record => record.source.path === live && record.source.personal === true && ["done", "canceled"].includes(record.values.status)
      && times.get(record.id) > 0 && times.get(record.id) < now - ROLL_AGE_MS && !linked.has(record.source.blockId) && canEdit(record, actor, { admin: false });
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
    for (let again = true; again;) {
      again = false;
      for (const record of all) {
        if (moving.has(record.id)) continue;
        for (const id of Array.isArray(record.values?.blockedBy) ? record.values.blockedBy : []) {
          for (let up = byId.get(id); up && moving.has(up.id); up = byId.get(up.values.parentId)) { moving.delete(up.id); again = true; }
        }
      }
    }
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
  async quietSync() {
    const sync = this.syncApi(), none = { ok: true, reason: "", release: async () => {} };
    if (!sync) return none;
    const status = () => { try { return sync.status() || {}; } catch { return {}; } };
    if (status().paused) return { ok: false, reason: "sync-paused", release: async () => {} };
    if (["off", "unsupported"].includes(status().state)) return none;
    try { if (typeof sync.syncNow === "function") await sync.syncNow(); } catch { return { ok: false, reason: "sync-failed", release: async () => {} }; }
    const after = status();
    if (after.state !== "synced" || after.behind || after.paused) return { ok: false, reason: "sync-not-settled", release: async () => {} };
    try { await sync.pause(ROLL_PAUSE_MS); } catch { return { ok: false, reason: "sync-failed", release: async () => {} }; }
    if (!status().paused) return { ok: false, reason: "sync-failed", release: async () => {} };
    return { ok: true, reason: "", release: async () => { try { await sync.resume(); } catch (error) { this.plugin.logger?.warn?.("tasks.rollover-resume-failed", { error: error?.name || "Error" }); } } };
  }
  rolledDocument(member, path, eol) {
    const fm = { added: todayIso(), updated: todayIso(), ...pageProperties(member) };
    return `${serialize(fm)}\n${MANAGED_NOTICE}\n\n# ${rolledTitle(path)}\n\n${emptyRegion("\n")}`.replace(/\r?\n/g, eol);
  }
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
      const there = new Map((parsePersonalTasks(base)?.tasks || []).map(task => [task.data.id, task.data]));
      const taken = removeBlocks(rawFrom, ids);
      for (const block of taken.blocks) if (there.has(block.data.id) && stable(there.get(block.data.id)) !== stable(block.data)) throw new Error("A task is in both member task notes with different data; both are kept for review.");
      const fresh = taken.blocks.filter(block => !there.has(block.data.id)), moved = new Set(ids);
      const title = id => this.records.get(id)?.values.title;
      const context = (path, data, inside) => ({ path, parent: !data.parentId ? null : inside(data.parentId) ? { title: title(data.parentId), path, blockId: `orbit-${data.parentId}` }
        : moved.has(data.parentId) ? { title: title(data.parentId), path: to, blockId: `orbit-${data.parentId}` } : this.parentLink(data.parentId) || null });
      let nextTo = insertBlocks(base, fresh);
      for (const block of fresh) nextTo = updatePersonalTask(nextTo, block.data.id, {}, context(to, block.data, id => moved.has(id) || there.has(id)));
      let nextFrom = taken.raw;
      for (const task of parsePersonalTasks(nextFrom)?.tasks || []) if (moved.has(task.data.parentId)) nextFrom = updatePersonalTask(nextFrom, task.data.id, {}, context(from, task.data, () => false));
      for (const [path, text] of [[to, nextTo], [from, nextFrom]]) {
        if (Buffer.byteLength(text, "utf8") > this.scope.maxFileBytes) throw new Error("Member task note exceeds 1 MiB; no text was written.");
        this.rememberWrittenParse(path, text, scanMarkdown(path, text, parseYaml, members), members);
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
  movedBetweenTaskFiles([before, after]) {
    const only = side => Object.keys(side).every(key => key === "id" || key === "source") && side.source && Object.keys(side.source).length === 1 && typeof side.source.path === "string";
    if (!only(before) || !only(after)) return false;
    const a = before.source.path, b = after.source.path;
    return isPersonalTaskPath(a) && isPersonalTaskPath(b) && a.slice(0, a.lastIndexOf("/")) === b.slice(0, b.lastIndexOf("/"));
  }
  boardFolder() { return `${place("boards")}/default`; }
  async boardLayout() {
    const nodes = await this.foldBoardFiles();
    this.noteBoardFold(nodes);
    return { nodes, revision: this.boardRevision || 0 };
  }
  noteBoardFold(nodes) {
    const key = stable(nodes);
    if (key === this.boardKey) return false;
    this.boardKey = key; this.boardRevision = (this.boardRevision || 0) + 1;
    return true;
  }
  async foldBoardFiles() {
    const adapter = this.app.vault.adapter, folder = this.boardFolder(), lists = [], cache = this.boardLists ||= new Map();
    if (!this.boardListing) this.boardListing = await adapter.exists(folder) ? (await adapter.list(folder)).files : [];
    const listed = new Set(this.boardListing);
    for (const file of this.boardListing) {
      const stat = this.app.vault.getAbstractFileByPath?.(file)?.stat;
      if (!fileOwner(file.slice(folder.length + 1)) || (stat?.size || 0) > BOARD_FILE_BYTES) continue;
      const stamp = Number.isFinite(stat?.mtime) && stat.mtime > 0 ? `${stat.size}:${stat.mtime}` : "", cached = cache.get(file);
      if (cached && (cached.written || (stamp && cached.stamp === stamp))) { lists.push(cached.list); continue; }
      assertPhysicalPath(adapter.getBasePath?.(), file);
      try { const list = parseLayout(await adapter.read(file)); cache.set(file, { stamp, list }); lists.push(list); }
      catch { cache.delete(file); }
    }
    for (const file of [...cache.keys()]) if (!listed.has(file)) cache.delete(file);
    return foldLayout(lists, { now: Date.now() });
  }
  journalHolds() {
    try {
      const journal = this.plugin.journal, state = journal?.held?.();
      return Boolean(state && (state.records?.length || state.files?.length)) || Boolean(journal?.errors?.()?.length);
    } catch { return true; }
  }
  setBoardLayout({ nodes } = {}) {
    const run = (this.boardQueue || Promise.resolve()).then(async () => {
      this.assertWrite(); await this.indexReady(); const actor = this.actor;
      if (!Array.isArray(nodes) || nodes.length > MAX_NODES || nodes.some(item => !layoutNode(item))) throw new Error("Provide nodes as a list of { id, x, y, at }: a task id, two finite numbers and an ISO time.");
      const device = deviceIdOf(this.app);
      if (!device) throw new Error("This device has no Orbit device ID yet. Reload Orbit Identity, then move the card again.");
      const adapter = this.app.vault.adapter, folder = this.boardFolder(), path = `${folder}/${fileName(actor, device)}`;
      assertPhysicalPath(adapter.getBasePath?.(), path);
      const before = await adapter.exists(path) ? await adapter.read(path) : "";
      const peers = await this.foldBoardFiles();
      const preserved = this.quarantinedPersistedIds();
      const complete = Boolean(this.stateKey) && !this.diagnostics.length && !this.hasQuarantinedTaskSource() && !this.journalHolds();
      const exists = id => !complete || this.records.has(id) || preserved.has(id) || this.archivedIds?.has(id) || Boolean(this.plugin.journal.get("task", id)) || Boolean(this.plugin.journal.heldRecord?.("task", id));
      const text = serializeLayout(mergeLayout(parseLayout(before), nodes, exists, { peers }));
      this.assertActor(actor);
      if (text !== before) {
        await this.ensureFolder(folder); await adapter.write(path, text);
        (this.boardLists ||= new Map()).set(path, { stamp: "", list: parseLayout(text), written: true });
        if (!this.boardListing?.includes(path)) this.boardListing = null;
      }
      await this.boardLayoutChanged();
      return { path, changed: text !== before };
    });
    this.boardQueue = run.catch(() => {});
    return run;
  }
  async boardLayoutChanged() {
    if (this.disposed) return;
    if (this.noteBoardFold(await this.foldBoardFiles())) this.app.workspace.trigger("orbit-board-layout:changed");
  }
  boardFileChanged(path) {
    if (this.disposed || typeof path !== "string" || !within(path, place("boards"))) return;
    this.boardListing = null; this.boardLists?.delete(path);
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
  async createDocument(path, content = "", { authorship = "agent" } = {}) {
    if (!["agent", "operator"].includes(authorship)) throw new Error("authorship is agent or operator.");
    this.assertWrite(); const actor = this.actor; await this.readyAccess();
    this.plugin.validateNotePath(path);
    this.assertAccess("create", path, { actor });
    if (typeof content !== "string" || content.length > 1048576) throw new Error("Document content is too large.");
    if (await this.app.vault.adapter.exists(path)) throw new Error("Document exists; nothing was overwritten.");
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (parent && !await this.app.vault.adapter.exists(parent)) throw new Error("Create the approved destination folder first.");
    const parsed = splitFrontmatter(content, parseYaml); let fm = parsed.properties;
    let section = null;
    if (inStore(path) || agentFolderOf(path) !== null || fm.workspace === "agent") section = "agent";
    else { try { section = this.plugin.extension?.sectionOf?.(path) ?? null; } catch { section = null; } }
    const kind = kindOf(fm, { section, path });
    if (kind === "agent-file") {
      const own = new Set([...KINDS["agent-file"].required, ...KINDS["agent-file"].optional]), model = new Set([...ORDER, ...LEGACY_KEYS]);
      fm = Object.fromEntries(Object.entries(fm).filter(([key]) => own.has(key) || !model.has(key)));
    } else if (kind !== "member-board") {
      fm = createdProperties(fm, actor, authorship);
    }
    if (!fm.added) fm.added = todayIso();
    if (!fm.updated) fm.updated = fm.added;
    this.assertActor(actor); this.plugin.validateNotePath(path);
    this.assertAccess("create", path, { actor });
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
    this.assertWrite(); const actor = this.actor; await this.readyAccess(); await this.indexReady();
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
      const task = this.parsedRecords(path, current).find(item => item.source.structure === "document");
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
      splitFrontmatter(current, parseYaml);
      const changes = Object.fromEntries(Object.entries(patch).filter(([key]) => MAP[key]).map(([key, value]) => [MAP[key], value]));
      if (patch.assignees !== undefined || patch.assignee !== undefined) changes.orbit_assignees = loginList(patch.assignees ?? patch.assignee);
      const task = this.parsedRecords(path, current).find(item => item.source.structure === "document");
      if (task && !task.source.stable) changes.orbit_document_id = task.id;
      changes.updated = todayIso();
      const next = patchProperties(current, changes, this.propertyOptions(path));
      const members = this.members();
      this.rememberWrittenParse(path, next, scanMarkdown(path, next, parseYaml, members), members);
      resultHash = digest(next); return next;
    });
    await this.audit({ action: "document-properties-completed", actor, path, intent });
    await this.scan(); return { path, documentHash: resultHash };
  }
  async exportCanvas(ids, { title = "Orbit tasks" } = {}) {
    this.assertWrite(); const actor = this.actor;
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_CANVAS_ITEMS || new Set(ids).size !== ids.length || ids.some(id => typeof id !== "string")) throw new Error("Provide 1–200 unique task/candidate IDs for Canvas export.");
    await this.indexReady(); await this.scan(); this.assertWrite();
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
    catch (error) {
      this.plugin.logger?.warn?.("workspace.canvas-history-failed", { path, error: error?.message || "Error" });
      throw Object.assign(new Error("Canvas {path} was created, but its history record could not be written. Check that file before you export again."), { values: { path } });
    }
    return { path: file.path, count: records.length, snapshot: true };
  }
  dispose() {
    this.disposed = true; clearTimeout(this.timer); clearTimeout(this.packTimer); clearTimeout(this.repairTimer); clearTimeout(this.boardTimer); clearTimeout(this.baselineTimer); this.baselineTimer = null;
    clearTimeout(this.persistRetryTimer); clearTimeout(this.sourceCacheTimer); this.persistRetryTimer = null; this.sourceCacheTimer = null;
    void this.writeSourceCache();
    void this.flushHistory({ final: true }).catch(() => {}).finally(() => this.flushBaseline());
    void this.historyStore.dispose?.().catch?.(() => {});
  }
}
module.exports = { WorkspaceService, patchProperties };
